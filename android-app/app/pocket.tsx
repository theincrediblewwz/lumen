import { useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  StyleSheet,
  Platform,
} from 'react-native';
import { Stack } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { requireNativeModule } from 'expo-modules-core';
import { useSQLiteContext } from 'expo-sqlite';
import { randomUUID } from 'expo-crypto';
import { accepted, batch, changes, type Book, type Sheet, type Note } from '@/data/pocket';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const fresh = (title: string): Sheet => ({ id: randomUUID(), title, rev: 1, items: [] });
const jade = '#226957';
export default function Pocket() {
  const db = useSQLiteContext(),
    insets = useSafeAreaInsets();
  const [book, setBook] = useState<Book>(() => {
    db.execSync('CREATE TABLE IF NOT EXISTS lumen_pocket (id INTEGER PRIMARY KEY, body TEXT NOT NULL)');
    const saved = db.getFirstSync<{ body: string }>('SELECT body FROM lumen_pocket WHERE id=1');
    if (saved) return JSON.parse(saved.body);
    const first = { boards: [fresh('随手记')], ack: {} };
    db.runSync('INSERT INTO lumen_pocket VALUES (1,?)', JSON.stringify(first));
    return first;
  });
  const [current, open] = useState(''),
    [name, rename] = useState<string | null>(null);
  const [draft, type] = useState(''),
    [check, toggle] = useState(false),
    [editing, edit] = useState('');
  const [pos, place] = useState<{ x: number; y: number }>();
  const [scanning, scan] = useState(false),
    [busy, lock] = useState(false),
    [permission, ask] = useCameraPermissions();
  const [width, measure] = useState(350);
  const input = useRef<TextInput>(null),
    scroll = useRef<ScrollView>(null),
    sending = useRef(false);
  const board = book.boards.find((b) => b.id === current);
  function save(next: Book) {
    db.runSync('UPDATE lumen_pocket SET body=? WHERE id=1', JSON.stringify(next));
    setBook(next);
  }
  function replace(b: Sheet) {
    save({ ...book, boards: book.boards.map((x) => (x.id === b.id ? b : x)) });
  }
  function clear() {
    type('');
    edit('');
    place(undefined);
    toggle(false);
  }
  function submit() {
    if (!board || !draft.trim()) return;
    const items = [...board.items];
    if (editing) {
      const i = items.findIndex((n) => n.id === editing),
        old = items[i];
      items[i] = { ...old, text: draft.trim(), check, done: check && old.done, rev: old.rev + 1 };
    } else {
      let y = pos?.y ?? Math.max(24, ...items.map((n) => n.y + 110));
      for (const text of (check ? draft.split('\n') : [draft]).map((x) => x.trim()).filter(Boolean)) {
        while (items.some((n) => Math.abs(n.y - y) < 94)) y += 104;
        items.push({ id: randomUUID(), text, check, done: false, rev: 1, x: pos?.x ?? 0.1, y });
        y += 110;
      }
      if (!pos) requestAnimationFrame(() => scroll.current?.scrollTo({ y: Math.max(0, y - 350) }));
    }
    replace({ ...board, items });
    clear();
  }
  async function send(data: string) {
    if (sending.current) return;
    sending.current = true;
    scan(false);
    lock(true);
    try {
      const t = JSON.parse(data);
      if (t.v !== 'lumen1' || !/^[a-f0-9]{16}$/.test(t.scope) || typeof t.key !== 'string') throw Error();
      const delta = batch(changes(book, t.scope));
      if (!delta.length) {
        Alert.alert('没有新的改动');
        return;
      }
      if (typeof t.host !== 'string' || !/^([0-9]{1,3}\.){3}[0-9]{1,3}$/.test(t.host)) throw Error();
      const allow = await new Promise<boolean>((resolve) =>
        Alert.alert(
          '同步到这台电脑？',
          t.host +
            ' · ' +
            delta.length +
            ' 块白板，共 ' +
            delta.reduce((s, b) => s + b.items.length, 0) +
            ' 个新增或修改的节点。请核对电脑端显示的地址。',
          [
            { text: '取消', onPress: () => resolve(false) },
            { text: '同步', onPress: () => resolve(true) },
          ],
          { cancelable: false },
        ),
      );
      if (!allow) return;
      const ok = await requireNativeModule('LumenPocket').send(
        t.host,
        t.port,
        t.key,
        JSON.stringify({ boards: delta }),
      );
      if (!ok) throw Error();
      const now = db.getFirstSync<{ body: string }>('SELECT body FROM lumen_pocket WHERE id=1');
      if (!now) throw Error();
      const next = accepted(JSON.parse(now.body), t.scope, delta);
      save(next);
      Alert.alert(
        changes(next, t.scope).length ? '本批已同步，请刷新二维码继续' : '已同步到临时白板',
        delta.length + ' 块白板 · ' + delta.reduce((s, b) => s + b.items.length, 0) + ' 个节点',
      );
    } catch {
      Alert.alert('同步未完成', '手机内容已保留。请检查同一局域网、电脑接收状态并重新扫码。');
    } finally {
      sending.current = false;
      lock(false);
    }
  }
  function note(n: Note) {
    return (
      <View style={[s.node, { top: n.y, left: n.x * Math.max(0, width - 230) }]} key={n.id}>
        {n.check && (
          <Pressable
            hitSlop={6}
            onPress={() =>
              board &&
              replace({
                ...board,
                items: board.items.map((i) => (i === n ? { ...i, done: !i.done, rev: i.rev + 1 } : i)),
              })
            }
          >
            <Text style={s.action}>{n.done ? '☑' : '☐'}</Text>
          </Pressable>
        )}
        <Pressable
          style={{ flex: 1 }}
          onPress={() => {
            edit(n.id);
            type(n.text);
            toggle(n.check);
            place(undefined);
            input.current?.focus();
          }}
        >
          <Text
            numberOfLines={3}
            style={{ fontSize: 16, lineHeight: 21, textDecorationLine: n.done ? 'line-through' : 'none' }}
          >
            {n.text}
          </Text>
        </Pressable>
      </View>
    );
  }
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: '#f7f9f6', paddingBottom: insets.bottom }}
    >
      <Stack.Screen
        options={{
          title: board?.title ?? '随手记',
          headerLeft: board
            ? () => (
                <Pressable
                  onPress={() => {
                    clear();
                    open('');
                    rename(null);
                  }}
                >
                  <Text style={s.action}>‹ 白板　</Text>
                </Pressable>
              )
            : undefined,
          headerRight: () =>
            board ? (
              <Pressable onPress={() => rename(board.title)}>
                <Text style={s.action}>改名</Text>
              </Pressable>
            ) : (
              <Pressable
                disabled={busy}
                onPress={async () => {
                  if (permission?.granted || (await ask()).granted) scan(true);
                  else Alert.alert('请允许使用相机扫码');
                }}
              >
                <Text style={s.action}>{busy ? '同步中…' : '扫码同步'}</Text>
              </Pressable>
            ),
        }}
      />
      {scanning ? (
        <>
          <CameraView
            style={{ flex: 1 }}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => void send(data)}
          />
          <Pressable style={s.row} onPress={() => scan(false)}>
            <Text>取消扫码</Text>
          </Pressable>
        </>
      ) : name !== null ? (
        <View style={s.row}>
          <TextInput
            autoFocus
            value={name}
            onChangeText={rename}
            style={s.input}
            maxLength={72}
            placeholder="白板名称"
          />
          <Pressable onPress={() => rename(null)}>
            <Text>取消</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              if (!name.trim()) return;
              if (board) replace({ ...board, title: name.trim(), rev: board.rev + 1 });
              else {
                const b = fresh(name.trim());
                save({ ...book, boards: [b, ...book.boards] });
                open(b.id);
              }
              rename(null);
            }}
          >
            <Text style={s.action}>保存</Text>
          </Pressable>
        </View>
      ) : !board ? (
        <ScrollView pointerEvents={busy ? 'none' : 'auto'} contentContainerStyle={{ padding: 18, gap: 12 }}>
          {book.boards.map((b) => (
            <Pressable key={b.id} style={s.row} onPress={() => open(b.id)}>
              <Text style={s.action}>◇</Text>
              <Text style={{ flex: 1, fontWeight: '600', fontSize: 17 }}>{b.title}</Text>
              <Text>{b.items.length}　›</Text>
            </Pressable>
          ))}
          <Pressable style={s.row} onPress={() => rename('')}>
            <Text style={s.action}>＋ 新建白板</Text>
          </Pressable>
        </ScrollView>
      ) : (
        <>
          <ScrollView
            ref={scroll}
            keyboardShouldPersistTaps="handled"
            onLayout={(e) => measure(e.nativeEvent.layout.width)}
          >
            <View style={{ height: Math.max(850, ...board.items.map((n) => n.y + 280)) }}>
              <Pressable
                style={StyleSheet.absoluteFill}
                onLongPress={(e) => {
                  const { locationX, locationY } = e.nativeEvent;
                  edit('');
                  place({
                    x: Math.min(1, Math.max(0, (locationX - 110) / Math.max(1, width - 230))),
                    y: Math.max(0, locationY - 30),
                  });
                  input.current?.focus();
                }}
              />
              {!board.items.length && !pos && (
                <Text pointerEvents="none" style={{ textAlign: 'center', marginTop: 200, color: '#60776e' }}>
                  长按空白处放置节点
                </Text>
              )}
              {board.items.map(note)}
              {pos && (
                <Text
                  pointerEvents="none"
                  style={[
                    s.node,
                    { top: pos.y, left: pos.x * (width - 230), color: jade, borderStyle: 'dashed' },
                  ]}
                >
                  新节点
                </Text>
              )}
            </View>
          </ScrollView>
          <View style={s.row}>
            {editing || pos ? (
              <Pressable onPress={clear}>
                <Text>取消</Text>
              </Pressable>
            ) : null}
            <Pressable accessibilityLabel="清单模式" onPress={() => toggle(!check)}>
              <Text style={[s.action, { fontSize: 22 }]}>{check ? '☑' : '☐'}</Text>
            </Pressable>
            <TextInput
              ref={input}
              multiline
              maxLength={12000}
              value={draft}
              onChangeText={type}
              style={s.input}
              placeholder={check ? '每行一项' : '记点什么…'}
            />
            <Pressable
              disabled={!draft.trim()}
              accessibilityLabel="发送"
              onPress={submit}
              style={{
                backgroundColor: draft.trim() ? jade : '#9fb9ae',
                borderRadius: 20,
                width: 38,
                height: 38,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: 'white', fontSize: 22 }}>↑</Text>
            </Pressable>
          </View>
        </>
      )}
    </KeyboardAvoidingView>
  );
}
const s = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    backgroundColor: 'white',
    borderRadius: 16,
  },
  node: {
    position: 'absolute',
    width: 220,
    borderWidth: 1,
    borderColor: '#cfe2d9',
    backgroundColor: 'white',
    padding: 12,
    borderRadius: 12,
    flexDirection: 'row',
    gap: 10,
    elevation: 2,
  },
  input: { flex: 1, padding: 10, fontSize: 16, backgroundColor: '#f3f6f4', borderRadius: 18, maxHeight: 140 },
  action: { color: jade, fontSize: 16, fontWeight: '600' },
});
