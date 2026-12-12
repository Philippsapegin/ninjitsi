"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '@/lib/jitsi/types';
import { MAX_CHAT_COMMANDS, splitChatCommands } from '@/server/chat-commands.mjs';

export interface RoomWidget {
  id:string;title:string;url:string;commands:string[];active?:boolean;unavailable?:boolean;
  commandActions?:Record<string,string>;
  version?:number;activation?:string;state:unknown;serverNow?:number;roundTripMs?:number;
  pollAfterMs?:number;
  messages?:Array<{id:string;text:string;senderName:string;timestamp:number}>;
}

function matchCommand(widgets:RoomWidget[],command:string) {
  for(const widget of widgets){
    if(widget.commands.includes(command))return {widget};
    const actions=widget.commandActions??{};
    if(Object.hasOwn(actions,command))return {widget,action:actions[command],payload:{}};
    for(const [key,action] of Object.entries(actions)){
      if(!key.endsWith('_*'))continue;
      const prefix=key.slice(0,-1);
      if(command.startsWith(prefix)&&command.length>prefix.length)return {widget,action,payload:{suffix:command.slice(prefix.length)}};
    }
  }
}

export function useRoomWidgets(room:string,token:string|null,active:boolean,chat:ChatMessage[]){
  const [widgets,setWidgets]=useState<RoomWidget[]>([]);
  const [messages,setMessages]=useState<ChatMessage[]>([]);
  const [error,setError]=useState('');
  const seen=useRef(new Set<string>());
  const messageCache=useRef(new Map<string,ChatMessage>());
  const stateRef=useRef<RoomWidget[]>([]);
  const commandQueue=useRef<Promise<void>>(Promise.resolve());
  const commandSession=useRef<AbortController|null>(null);
  const url=`/api/v1/rooms/${encodeURIComponent(room)}/widgets`;
  useEffect(()=>{
    stateRef.current=[];messageCache.current.clear();seen.current.clear();
    queueMicrotask(()=>{setWidgets([]);setMessages([]);setError('');});
  },[room]);
  const call=useCallback(async(id:string,action:string,body:object)=>{
    const started=performance.now();
    const response=await fetch(`${url}/${id}/${action}`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10_000)});
    const result=await response.json();
    if(!response.ok)throw new Error(result.error??'Widget unavailable');
    // A provider can publish its authoritative state in an action reply. Send
    // it to the overlay immediately, instead of waiting for the next poll.
    if(result.state&&typeof result.state==='object'){
      stateRef.current=stateRef.current.map(previous=>previous.id!==id?previous:
        previous.activation===result.activation&&typeof result.version==='number'&&(previous.version??0)>result.version?previous:
        {...previous,state:result.state,version:result.version??previous.version,active:typeof result.active==='boolean'?result.active:previous.active,
          activation:result.activation??previous.activation,serverNow:result.serverNow??previous.serverNow,roundTripMs:performance.now()-started});
      setWidgets(stateRef.current);
    }
    return result;
  },[token,url]);
  useEffect(()=>{
    if(!token||!active)return;
    const abort=new AbortController();let timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{
      const start=performance.now();
      try{
        const versions=Object.fromEntries(stateRef.current.map(widget=>[widget.id,widget.version??0]));
        const response=await fetch(`${url}?versions=${encodeURIComponent(JSON.stringify(versions))}`,{headers:{Authorization:`Bearer ${token}`},signal:abort.signal,cache:'no-store'});
        if(!response.ok)throw new Error('Widget connection unavailable');
        const data=await response.json() as {widgets:RoomWidget[]};
        if(abort.signal.aborted)return;
        stateRef.current=data.widgets.map(widget=>{
          const previous=stateRef.current.find(item=>item.id===widget.id);
          if(previous?.active&&widget.active&&previous.activation===widget.activation&&(previous.version??0)>(widget.version??0))return previous;
          return {...widget,state:widget.state??previous?.state,active:widget.unavailable?previous?.active:widget.active,
            activation:widget.activation??previous?.activation,roundTripMs:performance.now()-start};
        });
        let changedMessages=false;
        for(const widget of stateRef.current)for(const message of widget.messages??[]){
          if(typeof message.id!=='string'||typeof message.text!=='string'||!Number.isFinite(message.timestamp))continue;
          const id=`widget-${widget.id}-${message.id}`;
          if(!messageCache.current.has(id)){messageCache.current.set(id,{id,senderId:`widget:${widget.id}`,senderName:widget.title,
            text:message.text.slice(0,4000),timestamp:message.timestamp,isLocal:false,isBot:true});changedMessages=true;}
        }
        while(messageCache.current.size>500)messageCache.current.delete(messageCache.current.keys().next().value!);
        if(changedMessages)setMessages([...messageCache.current.values()]);
        setWidgets(stateRef.current);setError('');
      }catch{if(!abort.signal.aborted)setError('Не удалось связаться с виджетами комнаты');}
      if(!abort.signal.aborted)timer=setTimeout(()=>void poll(),Math.min(1000,...stateRef.current.map(w=>Math.max(100,w.pollAfterMs??1000))));
    };
    void poll();return()=>{abort.abort();clearTimeout(timer);};
  },[active,token,url]);
  useEffect(()=>{
    if(!token||!active)return;
    const session=new AbortController();
    commandSession.current=session;
    commandQueue.current=Promise.resolve();
    return ()=>session.abort();
  },[active,token,url]);
  useEffect(()=>{
    const session=commandSession.current;
    if(!token||!active||!widgets.length||!session||session.signal.aborted)return;
    for(const message of chat){
      if(!message.isLocal||message.isPrivate||message.isScoped||message.isBot||message.attachments?.length||seen.current.has(message.id))continue;
      const commands=splitChatCommands(message.text);
      const actions=commands.flatMap((line,index)=>{
        const command=line.split(/[ \t]/,1)[0].slice(1).toLowerCase();
        const match=matchCommand(widgets,command);
        return match?[{match,index}]:[];
      });
      if(!actions.length)continue;
      seen.current.add(message.id);
      commandQueue.current=commandQueue.current.then(async()=>{
        if(session.signal.aborted)return;
        if(commands.length>MAX_CHAT_COMMANDS){
          setError('At most 20 commands can be sent in one chat message');
          return;
        }
        for(const {match:{widget,action,payload},index} of actions){
          if(session.signal.aborted)return;
          const requestId=commands.length===1?message.id:message.id.slice(0,96)+'_'+index;
          try{await call(widget.id,action?'actions':'activate',{requestId,...(action?{action,payload}:{})});}
          catch(failure){if(!session.signal.aborted)setError((failure as Error).message);}
        }
      });
    }
  },[active,call,chat,token,widgets]);
  return {widgets:active?widgets:[],messages,error,call};
}
