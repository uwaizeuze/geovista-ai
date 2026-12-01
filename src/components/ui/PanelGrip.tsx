"use client";
import { useEffect, useRef } from "react";
import { GripHorizontal } from "lucide-react";

export function PanelGrip({label}:{label:string}) {
  const button=useRef<HTMLButtonElement>(null);
  const pointer=useRef<{id:number;x:number;y:number}|null>(null);
  const offset=useRef({x:0,y:0});
  function move(dx:number,dy:number) {
    const panel=button.current?.closest<HTMLElement>("aside,dialog");
    if(!panel)return;
    const rect=panel.getBoundingClientRect();
    const x=offset.current.x+Math.max(-rect.left,Math.min(dx,window.innerWidth-rect.right));
    const y=offset.current.y+Math.max(-rect.top,Math.min(dy,window.innerHeight-rect.bottom));
    panel.style.translate=x+"px "+y+"px";
    offset.current={x,y};
  }
  useEffect(()=>{
    const panel=button.current?.closest<HTMLElement>("aside,dialog");
    const reset=()=>{if(panel)panel.style.translate="";offset.current={x:0,y:0}};
    window.addEventListener("resize",reset);
    return ()=>{window.removeEventListener("resize",reset);reset()};
  },[]);
  return <button type="button" ref={button} aria-label={"Move "+label} title="Drag to move, or use the arrow keys" className="gv-focus flex h-9 w-9 shrink-0 touch-none cursor-grab items-center justify-center rounded text-slate-300 active:cursor-grabbing"
    onPointerDown={e=>{if(e.button!==0)return;e.currentTarget.setPointerCapture(e.pointerId);pointer.current={id:e.pointerId,x:e.clientX,y:e.clientY}}}
    onPointerMove={e=>{const p=pointer.current;if(p?.id!==e.pointerId)return;move(e.clientX-p.x,e.clientY-p.y);pointer.current={id:p.id,x:e.clientX,y:e.clientY}}}
    onLostPointerCapture={()=>{pointer.current=null}}
    onKeyDown={e=>{const steps:Record<string,[number,number]>={ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]};if(steps[e.key]){e.preventDefault();move(...steps[e.key])}}}><GripHorizontal size={18}/></button>
}
