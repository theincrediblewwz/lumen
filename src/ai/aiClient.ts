/**
 * AI 客户端（M5-2 / M5-3 前端侧）：把 provider 纯逻辑 + Rust 流式命令 + Tauri 事件
 * 粘合起来，并实现「工具调用」的 agentic 循环。
 *
 * 传输：buildChatRequest 构造 url/headers/body → invoke('ai_chat_stream') → 监听
 * ai://chunk 事件，用 parseSseChunkRich 增量解析出内容 / 工具调用 / finish_reason。
 * 非 Tauri（浏览器预览）用 fetch + ReadableStream 回退。
 *
 * 工具循环（M5-3）：若模型 finish_reason='tool_calls'，则本地执行工具、把结果作为
 * tool 消息回填，再发起下一轮，直到得到普通回答或达到最大轮数。
 */

import {
  buildChatRequest,
  parseSseChunkRich,
  accumulateToolCalls,
  accumulateReasoningDetails,
  requestInputTokens,
  type ChatMessage,
  type ToolCall,
  type ToolCallDelta,
} from './provider';
import { aiToolLimits, type AiSettings } from './aiSettings';
import { modelLimits, modelPreset, PROTOCOL_RESERVE, type ModelPreset } from './modelCatalog';
import { boardTools, WRITE_TOOL, executeTool, type ToolContext } from './tools';
import { CONVERSATION_TOOLS } from './conversationTools';
import { packToolHistory, type ToolHistory } from './toolHistory';

export interface RetryNotice {
  attempt: number;
  maxRetries: number;
  delayMs: number;
  reason: string;
}

export interface AiRoundTiming {
  round: number;
  preparationMs?: number;
  bridgeSetupMs?: number;
  headersMs?: number;
  firstBodyMs?: number;
  firstDeliveryMs?: number;
  firstReasoningMs?: number;
  firstTextMs?: number;
  streamMs?: number;
  retries: number;
  retryDelayMs: number;
  inputTokens?: number;
  inputBudget?: number;
  compactedRounds?: number;
  summaryOnly?: boolean;
}

export interface AiRunLimit {
  reason: 'toolRounds' | 'writeBatches' | 'input' | 'output';
  message: string;
}

export interface StreamHandlers {
  onDelta: (text: string) => void;
  onDone: () => void;
  onError: (message: string) => void;
  onLimit?: (notice: AiRunLimit) => void;
  /** 工具调用开始时的通知（用于 UI 显示"正在查阅…"），可选 */
  onToolStart?: (name: string) => void;
  /** Recheck permission before each provider round, including tool continuations. */
  beforeRequest?: () => Promise<void>;
  sessionId?: string;
  purpose?:'structured';
  onRoundResult?:(result:{finishReason:string|null;reasoningChars:number;contentChars:number})=>void;
  onRoundStart?: () => void;
  /** The server rejected this attempt before streaming; the transport will retry. */
  onRetry?: (notice: RetryNotice) => void;
  /** Presence only; raw model reasoning never crosses this UI callback. */
  onReasoning?: (characters:number) => void;
  onToolEnd?: () => void;
  /** Durations and counts only. Each round publishes an updated snapshot. */
  onRoundTiming?: (timing: AiRoundTiming) => void;
  onToolTiming?: (elapsedMs: number) => void;
  /** Caller-scoped tools for workflows with their own reads and confirmation. */
  tools?: { definitions: unknown[]; execute: (name: string, args: Record<string, unknown>) => Promise<unknown> };
}

export interface StreamHandle {
  cancel: () => void;
}

function inTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function newRequestId(): string {
  return 'ai-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

interface HttpSpec {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** 一轮请求的累积结果 */
interface RoundResult {
  terminated?:boolean;
  content: string;
  reasoning?: string;
  reasoningDetails?: Record<string,unknown>[];
  toolCalls: ToolCall[];
  finishReason: string | null;
  error?: string;
  cancelled?: boolean;
}

interface RoundCallbacks {
  onContent: (text: string) => void;
  onReasoning?: (characters:number) => void;
  onRetry?: (notice: RetryNotice) => void;
  onTiming?: (metric: TransportMetric, elapsedMs: number) => void;
}

type TransportMetric = 'bridgeSetupMs' | 'headersMs' | 'firstBodyMs' | 'firstDeliveryMs';

/** 可取消令牌 */
interface CancelToken {
  cancelled: boolean;
  /** 当前进行中一轮的取消函数 */
  cancelCurrent?: () => void;
}

function specFor(settings: AiSettings, messages: ChatMessage[], definitions: unknown[] | undefined, policy: ModelPreset | null, sessionId: string,finalRound=false): HttpSpec {
  return buildChatRequest(
    {
      kind: settings.kind,
      baseUrl: settings.baseUrl,
      endpointMode: settings.endpointMode,
      apiKey: settings.apiKey,
      model: settings.model,
      temperature: settings.temperature,
      maxTokens: settings.maxTokens,
      contextBudget: settings.contextBudget,
      reasoningEffort: settings.reasoningEffort,
      policy,
      sessionId,
      toolChoice:finalRound?'none':'auto',
    },
    messages,
    definitions,
  );
}

/** 运行一轮请求（Tauri 事件版），流式回调内容，Promise 收敛完整结果。 */
function runRoundTauri(spec: HttpSpec, cb: RoundCallbacks, token: CancelToken): Promise<RoundResult> {
  return new Promise((resolve) => {
    const requestId = newRequestId();
    let buffer = '';
    let content = '';
    let reasoning = '';
    const reasoningDetails: Record<string,unknown>[] = [];
    const toolDeltas: ToolCallDelta[] = [];
    let finishReason: string | null = null;
    let terminated=false;
    let settled = false;
    const setupStarted = cb.onTiming ? performance.now() : 0;
    let dispatchedAt = 0;
    let delivered = false;
    const unlisten: Array<() => void> = [];

    const cleanup = () => {
      for (const u of unlisten) {
        try {
          u();
        } catch {
          /* noop */
        }
      }
    };

    const finish = (extra?: Partial<RoundResult>) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        content,
        reasoning,
        reasoningDetails: accumulateReasoningDetails(reasoningDetails),
        toolCalls: accumulateToolCalls(toolDeltas),
        finishReason,
        terminated,
        ...extra,
      });
    };

    token.cancelCurrent = () => {
      import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke('ai_cancel', { requestId }))
        .catch(() => {});
      finish({ cancelled: true });
    };

    (async () => {
      const [{ invoke }, { listen }] = await Promise.all([import('@tauri-apps/api/core'), import('@tauri-apps/api/event')]);
      if (settled) return;

      const handleData = (data: string) => {
        buffer += data;
        const r = parseSseChunkRich(buffer);
        if(r.done||r.finishReason)terminated=true;
        buffer = r.rest;
        reasoning += r.reasoningDeltas.join('');
        reasoningDetails.push(...r.reasoningDetails);
        if (r.reasoningDeltas.length || r.reasoningDetails.length) cb.onReasoning?.(r.reasoningDeltas.reduce((n,d)=>n+d.length,0));
        for (const d of r.contentDeltas) {
          content += d;
          cb.onContent(d);
        }
        for (const t of r.toolCallDeltas) toolDeltas.push(t);
        if (r.finishReason) finishReason = r.finishReason;
        if(r.error){finish({error:r.error});return;}
      };

      const retain=(stop:()=>void)=>{if(settled||token.cancelled)stop();else unlisten.push(stop);};
      const listeners = [
        listen<{ requestId: string; data: string }>('ai://chunk', (e) => {
          if (e.payload.requestId !== requestId || settled) return;
          if (cb.onTiming && !delivered) {
            delivered = true;
            cb.onTiming('firstDeliveryMs', performance.now() - dispatchedAt);
          }
          handleData(e.payload.data);
        }).then(retain),
        listen<{ requestId: string }>('ai://done', (e) => {
          if (e.payload.requestId !== requestId || settled) return;
          // Flush a final unterminated data line only when the transport ends.
          if(buffer.trim())handleData('\n\n');
          finish();
        }).then(retain),
        listen<{ requestId: string; message: string }>('ai://error', (e) => {
          if (e.payload.requestId !== requestId) return;
          finish({ error: e.payload.message });
        }).then(retain),
        listen<RetryNotice & { requestId: string }>('ai://retry', (e) => {
          if (e.payload.requestId !== requestId || settled || token.cancelled) return;
          cb.onRetry?.(e.payload);
        }).then(retain),
      ];
      if (cb.onTiming) listeners.push(
        listen<{ requestId: string; milestone: 'headers' | 'firstBody'; elapsedMs: number }>('ai://timing', ({payload}) => {
          if (payload.requestId !== requestId || settled || token.cancelled) return;
          cb.onTiming?.(payload.milestone === 'headers' ? 'headersMs' : 'firstBodyMs', payload.elapsedMs);
        }).then(retain),
      );
      await Promise.all(listeners);

      try {
        if (settled || token.cancelled) return;
        if (cb.onTiming) {
          dispatchedAt = performance.now();
          cb.onTiming('bridgeSetupMs', dispatchedAt - setupStarted);
        }
        await invoke('ai_chat_stream', {
          requestId,
          url: spec.url,
          headers: spec.headers,
          body: spec.body,
          observeTiming: !!cb.onTiming,
        });
      } catch (err) {
        finish({ error: String(err) });
      }
    })().catch(err=>finish({error:String(err)}));
  });
}

/** 运行一轮请求（浏览器 fetch 版）。 */
function runRoundFetch(spec: HttpSpec, cb: RoundCallbacks, token: CancelToken): Promise<RoundResult> {
  return new Promise((resolve) => {
    const controller = new AbortController();
    let content = '';
    let reasoning = '';
    const reasoningDetails: Record<string,unknown>[] = [];
    const toolDeltas: ToolCallDelta[] = [];
    let finishReason: string | null = null;
    let terminated=false;
    let settled = false;

    const finish = (extra?: Partial<RoundResult>) => {
      if (settled) return;
      settled = true;
      resolve({ content, reasoning, reasoningDetails: accumulateReasoningDetails(reasoningDetails), toolCalls: accumulateToolCalls(toolDeltas), finishReason,terminated, ...extra });
    };

    token.cancelCurrent = () => {
      controller.abort();
      finish({ cancelled: true });
    };

    (async () => {
      try {
        const dispatchedAt = cb.onTiming ? performance.now() : 0;
        cb.onTiming?.('bridgeSetupMs', 0);
        const resp = await fetch(spec.url, {
          method: 'POST',
          headers: spec.headers,
          body: spec.body,
          signal: controller.signal,
        });
        if (!resp.ok) {
          const text = await resp.text().catch(() => '');
          throw new Error(`HTTP ${resp.status}: ${text.slice(0, 300)}`);
        }
        cb.onTiming?.('headersMs', performance.now() - dispatchedAt);
        const reader = resp.body?.getReader();
        if (!reader) throw new Error('无响应流');
        const decoder = new TextDecoder();
        let buffer = '';
        let delivered = false;
        // eslint-disable-next-line no-constant-condition
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (cb.onTiming && !delivered && value.length) {
            delivered = true;
            const elapsed = performance.now() - dispatchedAt;
            cb.onTiming('firstBodyMs', elapsed);
            cb.onTiming('firstDeliveryMs', elapsed);
          }
          buffer += decoder.decode(value, { stream: true });
          const r = parseSseChunkRich(buffer);
          if(r.done||r.finishReason)terminated=true;
          buffer = r.rest;
          reasoning += r.reasoningDeltas.join('');
          reasoningDetails.push(...r.reasoningDetails);
          if (r.reasoningDeltas.length || r.reasoningDetails.length) cb.onReasoning?.(r.reasoningDeltas.reduce((n,d)=>n+d.length,0));
          for (const d of r.contentDeltas) {
            content += d;
            cb.onContent(d);
          }
          for (const t of r.toolCallDeltas) toolDeltas.push(t);
          if (r.finishReason) finishReason = r.finishReason;
          if(r.error)throw new Error(r.error);
          if (r.done) break;
        }
        if(buffer.trim()){
          const tail=parseSseChunkRich(buffer+decoder.decode()+'\n\n');
          if(tail.done||tail.finishReason)terminated=true;
          reasoning+=tail.reasoningDeltas.join('');reasoningDetails.push(...tail.reasoningDetails);
          if(tail.reasoningDeltas.length||tail.reasoningDetails.length)cb.onReasoning?.(tail.reasoningDeltas.reduce((n,d)=>n+d.length,0));
          for(const d of tail.contentDeltas){content+=d;cb.onContent(d);}
          toolDeltas.push(...tail.toolCallDeltas);if(tail.finishReason)finishReason=tail.finishReason;
          if(tail.error)throw new Error(tail.error);
        }
        finish();
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') finish({ cancelled: true });
        else finish({ error: String(err) });
      }
    })();
  });
}

const runRound = (spec: HttpSpec, cb: RoundCallbacks, token: CancelToken) =>
  inTauri() ? runRoundTauri(spec, cb, token) : runRoundFetch(spec, cb, token);

/**
 * 带工具循环的对话（M5-3）。传入 toolCtx 则启用白板工具。
 */
export function streamChatAgentic(
  settings: AiSettings,
  messages: ChatMessage[],
  handlers: StreamHandlers,
  toolCtx?: ToolContext,
): StreamHandle {
  const policy = structuredClone(modelPreset(settings.model, settings.baseUrl)) ?? null;
  const providerLimits = modelLimits(settings.model, settings.maxTokens, settings.baseUrl, policy);
  const inputBudget = Math.min(settings.contextBudget, providerLimits.maxInput);
  settings = { ...settings, contextBudget: inputBudget };
  const limits = aiToolLimits(settings);
  const sessionId = handlers.sessionId ?? newRequestId();
  const token: CancelToken = { cancelled: false };
  const toolCancellation = toolCtx ? new AbortController() : undefined;
  if (toolCtx) {
    toolCtx.cancelled = () => token.cancelled;
    toolCtx.signal = toolCancellation?.signal;
  }
  const definitions = handlers.tools?.definitions ?? toolCtx?.definitions ?? (toolCtx ? boardTools(inputBudget,toolCtx.shareBoard!==false,!!toolCtx.applyOperations,toolCtx.conversationMessages?CONVERSATION_TOOLS:[]) : undefined);
  const hasTools = !!definitions?.length;

  (async () => {
    const base = messages.slice();
    const baseTokens = requestInputTokens(base, definitions);
    const minOutputRoom = Math.min(providerLimits.output, 8192, Math.floor(providerLimits.window * .15));
    const historyBudget = hasTools ? Math.min(inputBudget, Math.max(baseTokens + 512, providerLimits.window - PROTOCOL_RESERVE - minOutputRoom)) : inputBudget;
    const history: ToolHistory = { rounds: [], compacted: 0, receipts: [], reads: [] };
    let finalLimit: AiRunLimit | undefined;
    let writeBatches = 0;
    const endWithLimit = (notice: AiRunLimit, hasSummary = false) => {
      if (handlers.onLimit) handlers.onLimit(notice);
      else if (hasSummary) handlers.onDone();
      else handlers.onError(notice.message);
    };
    try {
      const maxRounds = hasTools ? limits.toolRounds + 1 : 1;
      for (let round = 0; round < maxRounds; round++) {
        if (token.cancelled) break;
        const timing: AiRoundTiming = { round: round + 1, retries: 0, retryDelayMs: 0 };
        const publish = handlers.onRoundTiming ? (update: Partial<AiRoundTiming>) => {
          Object.assign(timing, update);
          handlers.onRoundTiming?.({ ...timing });
        } : undefined;
        const preparationStarted = publish ? performance.now() : 0;
        let spec: HttpSpec;
        try {
          const convo = packToolHistory(base, history, definitions, historyBudget, !!finalLimit);
          if (!convo) {
            endWithLimit({ reason: 'input', message: `上下文预算 ${inputBudget.toLocaleString()} tokens 不足以保留当前问题和必要的工具回执。请调高上下文预算或缩小本次范围。` });
            return;
          }
          publish?.({ inputTokens: requestInputTokens(convo, definitions), inputBudget, compactedRounds: history.compacted, summaryOnly: !!finalLimit });
          await handlers.beforeRequest?.();
          if (token.cancelled) break;
          spec = specFor(settings, convo, definitions, policy, sessionId, !!finalLimit);
        } finally {
          publish?.({ preparationMs: performance.now() - preparationStarted });
        }
        handlers.onRoundStart?.();
        const roundStarted = publish ? performance.now() : 0;
        const result = await runRound(spec, {
          onTiming: publish ? (metric, elapsedMs) => publish({ [metric]: elapsedMs }) : undefined,
          onContent: text => {
            if (timing.firstTextMs === undefined && text.trim()) publish?.({ firstTextMs: performance.now() - roundStarted });
            handlers.onDelta(text);
          },
          onReasoning: characters => {
            if (timing.firstReasoningMs === undefined) publish?.({ firstReasoningMs: performance.now() - roundStarted });
            handlers.onReasoning?.(characters);
          },
          onRetry: notice => {
            publish?.({ retries: timing.retries + 1, retryDelayMs: timing.retryDelayMs + notice.delayMs });
            handlers.onRetry?.(notice);
          },
        }, token);
        publish?.({ streamMs: performance.now() - roundStarted });

        if (result.cancelled || token.cancelled) {
          handlers.onDone();
          return;
        }
        if (result.error) {
          handlers.onError(result.error);
          return;
        }

        handlers.onRoundResult?.({finishReason:result.finishReason,reasoningChars:result.reasoning?.length??0,contentChars:result.content.length});
        if(handlers.purpose==='structured'){
          if(result.finishReason==='length')throw new Error(result.content.trim()?'模型达到输出上限，树结构尚未完整生成。请提高连接的输出额度或减少本次整理范围；原文保留，白板尚未改动。':'思考已达到输出上限，尚未生成树结构正文。思考和正文共用输出额度，请提高输出上限或关闭深入分析后重试；原文保留，白板尚未改动。');
          if(!result.terminated)throw new Error('结构分析的响应流提前结束，未收到完成标记。原文保留，白板尚未改动，请重试。');
          if(result.finishReason&&result.finishReason!=='stop')throw new Error(`结构分析未正常完成（${result.finishReason}），原文保留，白板尚未改动。`);
          if(!result.content.trim())throw new Error(result.reasoning?'模型仅返回思考，未生成树结构正文。可关闭深入分析或调整输出额度后重试；原文保留，白板尚未改动。':'模型结束了响应，但未返回树结构正文。原文保留，白板尚未改动，请检查模型设置后重试。');
        }

        if (result.finishReason === 'length') {
          const message = result.content.trim() ? '模型达到了本次请求的输出额度，回答尚未完整。' : '模型达到了本次请求的输出额度，尚未返回正文。';
          endWithLimit({ reason: 'output', message: `${finalLimit ? `${finalLimit.message} ` : ''}${message} 可检查最大输出和思考强度设置后继续。` });
          return;
        }
        if (finalLimit) {
          const hasSummary = result.finishReason !== 'tool_calls' && result.toolCalls.length === 0 && !!result.content.trim();
          endWithLimit(hasSummary ? finalLimit : { ...finalLimit, message: `${finalLimit.message} 模型尚未返回收尾说明。` }, hasSummary);
          return;
        }

        if (result.finishReason === 'tool_calls' && result.toolCalls.length > 0 && hasTools) {
          const turn: ChatMessage[] = [{
            role: 'assistant',
            content: result.content,
            tool_calls: result.toolCalls,
            ...(result.reasoning ? { reasoning_content: result.reasoning } : {}),
            ...(result.reasoningDetails?.length ? { reasoning_details: result.reasoningDetails } : {}),
          }];
          const toolRoom = Math.max(0, historyBudget - baseTokens);
          const requestTokens = requestInputTokens(turn);
          const readChars = Math.max(0, Math.floor((toolRoom - Math.min(requestTokens, toolRoom / 2) - 256) / result.toolCalls.length));
          if (toolCtx) toolCtx.maxDocChars = readChars;
          for (const call of result.toolCalls) {
            if (token.cancelled) break;
            handlers.onToolStart?.(call.function.name);
            const isBoardWrite = !handlers.tools && (
              (call.function.name === WRITE_TOOL.function.name && !!toolCtx?.applyOperations) ||
              (call.function.name === 'propose_board_changes' && !!toolCtx?.proposeCurrent));
            let args: Record<string, unknown> = {};
            try {
              args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
            } catch {
              if(isBoardWrite)throw new Error('AI 操作参数不是有效 JSON，本批未执行。');
              args = {};
            }
            if(!args||typeof args!=='object'||Array.isArray(args)){
              if(isBoardWrite)throw new Error('AI 操作参数须为JSON对象，本批未执行。');
              args={};
            }
            let output: string;
            if (isBoardWrite && writeBatches >= limits.boardWriteBatches) {
              finalLimit = { reason: 'writeBatches', message: `单次发送已达白板写入批次上限（${limits.boardWriteBatches} 批）。可在 AI 设置的生成参数中调高。` };
              output = JSON.stringify({ error: finalLimit.message, applied: false });
            } else if (toolCtx && !isBoardWrite && readChars < 128) {
              output = JSON.stringify({ budgetLimited: true, message: '本轮读取的上下文空间不足，请减少一轮的读取数量或缩小查询范围。' });
            } else {
              if (isBoardWrite) writeBatches++;
              const toolStarted = handlers.onToolTiming ? performance.now() : 0;
              try {
                output = handlers.tools ? JSON.stringify(await handlers.tools.execute(call.function.name, args)) ?? '' : await executeTool(call.function.name, args, toolCtx!, call.id);
              } finally {
                handlers.onToolTiming?.(performance.now() - toolStarted);
              }
            }
            handlers.onToolEnd?.();
            turn.push({ role: 'tool', tool_call_id: call.id, content: output });
          }
          if (token.cancelled) break;
          history.rounds.push(turn);
          if (round + 1 >= limits.toolRounds && !finalLimit) {
            finalLimit = { reason: 'toolRounds', message: `单次发送已达工具轮次上限（${limits.toolRounds} 轮）。可在 AI 设置的生成参数中调高。` };
          }
          continue;
        }

        // A thinking-only/empty response must not silently appear as success.
        if(!result.content.trim())throw Error('模型未返回可见回答，问题原文已保留。请检查模型或连接后重试；已完成的白板操作仍保留。');
        // 普通回答，结束
        handlers.onDone();
        return;
      }
      // 超过最大轮数
      handlers.onDone();
    } catch (err) {
      handlers.onError(err instanceof Error?err.message:String(err));
    }
  })();

  return {
    cancel: () => {
      token.cancelled = true;
      toolCancellation?.abort();
      token.cancelCurrent?.();
    },
  };
}

/** 无工具的简单流式对话（保留给不需要白板上下文的场景）。 */
export function streamChat(
  settings: AiSettings,
  messages: ChatMessage[],
  handlers: StreamHandlers,
): StreamHandle {
  return streamChatAgentic(settings, messages, handlers);
}
