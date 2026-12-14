import React,{useEffect,useState} from 'react';
import {t} from '../i18n';
import type {WsMessage} from '../types';
import {validShape,type ClubShape} from '../../club_shape';
import './interval.css';

export type IntervalData=Extract<WsMessage,{type:'HALF_EDIT'}> & {until:number;invalid?:boolean};
type Props={data:IntervalData;connected:boolean;storageKey:string;send:(msg:unknown)=>boolean};

export function IntervalEditor({data,connected,storageKey,send}:Props){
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
  return <div className="fc-interval" role="dialog" aria-modal="true" aria-label={t('ceremony.half_time')} onKeyDown={e=>e.stopPropagation()}>
    <section>
      <header><strong>{t('ceremony.half_time')} {data.score.join(' – ')}</strong><time>{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</time></header>
      <p>{data.kickoff?(t('interval.ourKick')):(t('interval.theirKick'))}</p>
      <nav>
        <button aria-pressed={mode==='home'} onClick={()=>{setMode('home');select(undefined)}}>{t('interval.ourBall')}</button>
        <button aria-pressed={mode==='away'} onClick={()=>{setMode('away');select(undefined)}}>{t('interval.theirBall')}</button>
        <button onClick={()=>setZoom(!zoom)}>{zoom?(t('interval.fit')):(t('interval.zoom'))}</button>
      </nav>
      <p role="status">{!connected?(t('interval.reconnect')):data.locked?(t('interval.waiting')):!seconds?(t('interval.resuming')):data.invalid?(t('interval.invalid')):selected===undefined?(t('interval.help')):
        '#'+(selected+1)+' '+data.positions[selected]+(t('interval.target'))}</p>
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
        <p>{t('interval.expires')}</p>
        <footer>
          <button disabled={!connected} onClick={()=>submit(null)}>{t('interval.keep')}</button>
          <button disabled={!connected || !validShape(draft)} onClick={()=>submit(draft)}>{t('interval.confirm')}</button>
        </footer>
      </>}
    </section>
  </div>;
}
