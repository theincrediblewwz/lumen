import {renderMarkdown} from 'desktop/reader/engine';
import {restoreHighlightColor} from 'desktop/reader/highlight';
import {fitDisplayMath} from 'desktop/components/fitDisplayMath';
import DOMPurify from 'dompurify';
import katex from 'katex';

const root=document.getElementById('body')!;
let ticket=0;
window['prepare']=async (id:number,opts:any)=>{
  ticket=id;
  window['ready']=0;
  try{
    const {text,size,family,color,task,done}=opts;
    root.style.fontFamily=({system:'system-ui',serif:'serif',sans:'sans-serif',mono:'monospace'})[family]||'sans-serif';
    root.style.fontSize=size+'px';
    root.style.color=color;
    root.style.textDecoration=done?'line-through':'none';
    root.classList.toggle('task',task);
    // Same flags and restrictions as MarkdownView / node-title, plus no network content.
    root.innerHTML=DOMPurify.sanitize(renderMarkdown(text,undefined,{guessMath:true,preserveLines:true}).html,
      {FORBID_TAGS:['img','iframe','style','script','input','form','video','audio','object','svg'],FORBID_ATTR:['style','src','srcset']});
    root.querySelectorAll('mark').forEach(restoreHighlightColor);
    for(const el of root.querySelectorAll<HTMLElement>('.math')){
      try{katex.render(el.dataset.tex||'',el,{displayMode:el.classList.contains('math-block'),throwOnError:false,
          output:'html',trust:false,strict:false,maxSize:50});}
      catch{el.textContent=el.dataset.tex||'';}
    }
    void root.offsetHeight;
    await document.fonts.ready;
    if(id!==ticket)return;
    fitDisplayMath([root]);
    for(const el of root.querySelectorAll<HTMLElement>('.math-inline .katex,table')){
      if(el.scrollWidth>root.clientWidth)el.style.fontSize=(parseFloat(getComputedStyle(el).fontSize)*(root.clientWidth-3)/el.scrollWidth)+'px';
    }
    window['ready']=Math.ceil(root.getBoundingClientRect().height*devicePixelRatio)+2;
  } catch {if(id===ticket)window['ready']=-1;}
};
