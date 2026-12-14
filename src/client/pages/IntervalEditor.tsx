import React,{useEffect,useState} from 'react';
import {getLocale} from '../i18n';
import type {WsMessage} from '../types';
import {validShape,type ClubShape} from '../../club_shape';
import './interval.css';

export type IntervalData=Extract<WsMessage,{type:'HALF_EDIT'}> & {until:number;invalid?:boolean};
type Props={data:IntervalData;connected:boolean;storageKey:string;send:(msg:unknown)=>boolean};

export function IntervalEditor({data,connected,storageKey,send}:Props){
  const ja=getLocale()==='ja';
  const [mode,setMode]=useState<'home'|'away'>(data.kickoff?'home':'away');
  const [draft,setDraft]=useState<ClubShape>(()=>{
    try {
      const stored=JSON.parse(sessionStorage.getItem(storageKey)??'null');
      if(validShape(stored))return stored;
    }catch{}
    return data.shape;
  });
  const [selected,select]=useState<number>();
  const [zoom,setZoom]=useState(false);
  const [now,tick]=useState(Date.now);
  useEffect(()=>{
    const timer=setInterval(()=>tick(Date.now()),250);
    return ()=>clearInterval(timer);
  },[]);
  useEffect(()=>{
    try {
      if(data.locked)sessionStorage.removeItem(storageKey);

    }catch{}
  },[data.locked,draft,storageKey]);
  const seconds=Math.max(0,Math.min(180,Math.ceil((data.until-now)/1000)));
  const layout=(data.locked?data.shape:draft)[mode];
  const disabled=data.locked || seconds===0;
  function place(col:number,row:number,index:number){
    if(disabled)return;
    if(selected===undefined){if(index>=0)select(index);return}
    const next=layout.slice();
    if(index>=0)next[index]=layout[selected];
    next[selected]={col,row};
    const updated={...draft,[mode]:next};
    try{sessionStorage.setItem(storageKey,JSON.stringify(updated))}catch{}
    setDraft(updated);
    select(undefined);
  }
  const submit=(shape:ClubShape|null)=>send({type:'HALF_READY',turn:data.turn,shape});
  if(data.until-now>180000)return null;
  return <div className="fc-interval" role="dialog" aria-modal="true" aria-label="Half time" onKeyDown={e=>e.stopPropagation()}>
    <section>
      <header><strong>HALF TIME　{data.score.join(' – ')}</strong><time>{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</time></header>
      <p>{data.kickoff?(ja?'後半は自チームのキックオフ':'Your kickoff'):(ja?'後半は相手のキックオフ':'Opponent kickoff')}</p>
      <nav>
        <button aria-pressed={mode==='home'} onClick={()=>{setMode('home');select(undefined)}}>{ja?'自分が蹴る':'Your ball'}</button>
        <button aria-pressed={mode==='away'} onClick={()=>{setMode('away');select(undefined)}}>{ja?'相手が蹴る':'Their ball'}</button>
        <button onClick={()=>setZoom(!zoom)}>{zoom?(ja?'全体':'Fit'):(ja?'拡大':'Zoom')}</button>
      </nav>
      <p role="status">{!connected?(ja?'再接続中…':'Reconnecting…'):data.locked?(ja?'確定済み・相手を待っています':'Ready · Waiting for opponent'):!seconds?(ja?'後半を準備中…':'Resuming…'):data.invalid?(ja?'配置を確認してください':'Check positions'):selected===undefined?(ja?'選手を選び、移動先をタップ。選手同士は入れ替え。':'Select a player, then a destination to move or swap.'):
        '#'+(selected+1)+' '+data.positions[selected]+(ja?'　移動先を選択':' · Pick a destination')}</p>
      <div className="fc-scroll"><div className={'fc-half'+(zoom?' zoom':'')}>
        {Array.from({length:374},(_,i)=>{
          const col=i%22,row=16-Math.floor(i/22);
          const index=layout.findIndex(p=>p.col===col && p.row===row);
          return <button key={i} disabled={disabled} aria-label={index<0?col+','+row:'#'+(index+1)+' '+data.positions[index]}
            aria-pressed={index>=0 && selected===index} onClick={()=>place(col,row,index)}>
            {index>=0 && <span>{index+1}</span>}
          </button>
        })}
      </div></div>
      {!disabled && <>
        <p>{ja?'時間切れの場合は変更前の布陣で再開します。':'Unconfirmed changes expire at zero.'}</p>
        <footer>
          <button disabled={!connected} onClick={()=>submit(null)}>{ja?'変更なしで確定':'Keep original'}</button>
          <button disabled={!connected || !validShape(draft)} onClick={()=>submit(draft)}>{ja?'布陣を確定':'Confirm'}</button>
        </footer>
      </>}
    </section>
  </div>;
}
