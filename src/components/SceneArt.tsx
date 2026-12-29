import type { ReactNode } from "react";

import { cn } from "../lib/utils";

/**
 * Drawn scenes of the page headers and the guide and tool lists. One world (mountains over a lake), one light
 * (upper left): every form has a lit side, a dark side and a shadow. Colours come from the --scene-* tokens.
 * All scenes are decoration beside a heading, so they are hidden from assistive technology.
 */
export type SceneName = "lookout" | "trail" | "terraces" | "summits" | "survey" | "map" | "contours" | "steps" | "bridge" | "channel" | "orchard" | "calendar";

/** A mountain: dark body, lit left face, optional snow. */
function Peak({ x, y, w, h, far = false, snow = false }: { x: number; y: number; w: number; h: number; far?: boolean; snow?: boolean }) {
  const top = y - h;
  const at = (dx: number, dy: number): string => `${(x + dx * w).toFixed(1)} ${(top + dy * h).toFixed(1)}`;
  return <g>
    <path d={`M${at(-0.5, 1)}L${at(0, 0)}L${at(0.5, 1)}z`} fill={far ? "var(--scene-mid)" : "var(--scene-deep)"} />
    <path d={`M${at(-0.5, 1)}L${at(0, 0)}L${at(0.05, 0.3)}L${at(-0.03, 0.5)}L${at(0.07, 0.72)}L${at(0, 1)}z`} fill={far ? "var(--scene-far)" : "var(--scene-near)"} />
    {snow && <>
      <path d={`M${at(0, 0)}L${at(0.14, 0.28)}L${at(0.08, 0.25)}L${at(0.04, 0.33)}z`} fill="var(--scene-haze)" />
      <path d={`M${at(0, 0)}L${at(0.04, 0.33)}L${at(-0.02, 0.25)}L${at(-0.07, 0.35)}L${at(-0.14, 0.28)}z`} fill="var(--scene-snow)" />
    </>}
  </g>;
}

function Pine({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return <g transform={`translate(${x} ${y}) scale(${s})`}>
    <ellipse cx="5" cy="0" rx="13" ry="2.5" fill="var(--scene-ink)" opacity=".25" />
    <path d="M-1.5 0h3v-8h-3z" fill="var(--scene-ink)" />
    <path d="M0-42 13-6H-13z" fill="var(--scene-dark)" /><path d="M0-42 2-6H-13z" fill="var(--scene-pine)" />
  </g>;
}

function Flag({ x, y, h = 34 }: { x: number; y: number; h?: number }) {
  return <g><path d={`M${x} ${y}v-${h}`} stroke="var(--scene-ink)" strokeWidth="2.5" /><path d={`M${x + 1} ${y - h}l18 6-18 7z`} fill="var(--scene-flag)" /></g>;
}

function Hiker({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return <g transform={`translate(${x} ${y}) scale(${s})`}>
    <ellipse cx="4" cy="0" rx="12" ry="2" fill="var(--scene-ink)" opacity=".3" />
    <path d="M-5 0l4-13 3 0 5 13M12 0 7-19" stroke="var(--scene-ink)" strokeWidth="3" strokeLinecap="round" fill="none" />
    <path d="M-4-12l1-14q5-4 8 1l1 13z" fill="var(--scene-snow)" /><path d="M-9-14l1-11q4-3 6 0l-1 12z" fill="var(--scene-flag)" />
    <circle cx="2" cy="-32" r="4.5" fill="var(--scene-ink)" />
  </g>;
}

const WATER = <><path d="M0 186h640v54H0z" fill="var(--scene-water)" /><path d="M330 200h60m30 0h22M470 214h80m24 0h16M250 222h44" stroke="var(--scene-snow)" strokeWidth="2" strokeLinecap="round" opacity=".7" /></>;
const HILL = <><path d="M120 240c90-70 190-84 300-66 90 14 150-10 220-22v88z" fill="var(--scene-deep)" /><path d="M120 240c90-70 190-84 300-66 24 4 44 5 64 4-110 6-210 18-300 62z" fill="var(--scene-near)" /></>;
const RANGE = <><Peak x={250} y={200} w={250} h={96} far /><Peak x={560} y={200} w={300} h={126} far snow /></>;

const SCENES: Record<SceneName, ReactNode> = {
  // A weather mast and a lookout hut: reading today's conditions.
  lookout: <>{RANGE}{HILL}
    <path d="M430 172h78l20 4h-90z" fill="var(--scene-ink)" opacity=".28" />
    <path d="M436 128h34v45h-34z" fill="var(--scene-snow)" /><path d="M470 128h30v45h-30z" fill="var(--scene-haze)" />
    <path d="M428 130l25-24 53 0 4 24z" fill="var(--scene-dark)" /><path d="M428 130l25-24 14 24z" fill="var(--scene-mid)" />
    <path d="M444 140h18v14h-18z" fill="var(--scene-sun)" /><path d="M478 144h14v29h-14z" fill="var(--scene-dark)" />
    <path d="M552 168V72" stroke="var(--scene-ink)" strokeWidth="3" /><path d="M552 90l-14 78m14-78 14 78" stroke="var(--scene-ink)" strokeWidth="1.5" />
    <path d="M534 74h36" stroke="var(--scene-ink)" strokeWidth="2.5" /><circle cx="534" cy="74" r="5" fill="var(--scene-snow)" /><circle cx="570" cy="74" r="5" fill="var(--scene-snow)" />
    <path d="M553 80l34 5v10l-34 5z" fill="var(--scene-flag)" /><path d="M565 82v17m11-15v13" stroke="var(--scene-snow)" strokeWidth="4" />
    <Pine x={392} y={176} s={0.9} /><Pine x={370} y={184} s={1.15} /><Pine x={612} y={166} s={1.1} /></>,
  // Three camps on one slope: the stop, the entry and the target of a plan.
  trail: <><Peak x={250} y={210} w={260} h={92} far />
    <path d="M230 240 512 36l128 128v76z" fill="var(--scene-deep)" /><path d="M230 240 512 36l12 48-30 34 24 40-34 82z" fill="var(--scene-near)" />
    <path d="M512 36l34 34-16-4-10 16-10-18-24 14-8-2z" fill="var(--scene-snow)" />
    <path d="M280 226c60 0 70-30 110-34s60-10 40-32 20-34 44-44 10-26 28-52" stroke="var(--scene-snow)" strokeWidth="3" strokeDasharray="1 8" strokeLinecap="round" fill="none" />
    <Flag x={512} y={38} h={30} /><path d="M326 214l16-24 16 24z" fill="var(--scene-snow)" /><path d="M342 190l16 24h-10z" fill="var(--scene-haze)" />
    <Hiker x={424} y={160} /><Pine x={296} y={232} s={1} /><Pine x={574} y={196} s={0.9} /><Pine x={600} y={216} s={1.2} /><Pine x={556} y={222} s={1.1} /></>,
  // Terraced fields, planted one step at a time.
  terraces: <>{RANGE}
    {[[150, 222, 0], [236, 200, 1], [322, 178, 2], [408, 156, 3], [494, 134, 4]].map(([x, y, i]) => <g key={x}>
      <path d={`M${x} ${y}q40-12 90-10H640v${240 - y + 10}H${x - 40}z`} fill={i % 2 ? "var(--scene-near)" : "var(--scene-pine)"} />
      <path d={`M${x} ${y}q40-12 90-10H640v7H${x + 80}q-46 0-82 12z`} fill="var(--scene-haze)" />
      {[0, 1].map((n) => <g key={n} transform={`translate(${x + 42 + n * 34} ${y - 6}) scale(${0.55 + i * 0.16})`}>
        <path d="M0 0v-16" stroke="var(--scene-ink)" strokeWidth="3" /><circle cx="0" cy="-24" r="12" fill="var(--scene-dark)" /><path d="M-12-24a12 12 0 0 1 17-11q-10 6-7 22a12 12 0 0 1-10-11z" fill="var(--scene-mid)" /></g>)}
    </g>)}
    <path d="M584 124v-26h32v26z" fill="var(--scene-snow)" /><path d="M576 100l24-18 24 18z" fill="var(--scene-flag)" /><path d="M596 108h9v16h-9z" fill="var(--scene-ink)" /></>,
  // Peaks of different heights: sectors ranked by strength.
  summits: <><Peak x={210} y={190} w={170} h={62} far /><Peak x={560} y={190} w={210} h={96} far snow /><Peak x={320} y={190} w={190} h={92} /><Peak x={600} y={190} w={150} h={70} /><Peak x={452} y={190} w={240} h={150} snow />
    {WATER}<path d="M332 190h240l-122 34z" fill="var(--scene-deep)" opacity=".28" /><Flag x={452} y={42} h={28} /></>,
  // A surveyor's instrument over a measured line.
  survey: <>{RANGE}{HILL}
    <path d="M462 176l22-62m40 62-22-62m-9 0v64" stroke="var(--scene-ink)" strokeWidth="4" strokeLinecap="round" /><path d="M476 108h34v8h-34z" fill="var(--scene-ink)" />
    <path d="M472 78h42q6 0 6 6v18q0 6-6 6h-42z" fill="var(--scene-flag)" /><path d="M472 78h42q6 0 6 6v4h-48z" fill="var(--scene-sun)" /><path d="M456 84h18v16h-18z" fill="var(--scene-ink)" /><circle cx="456" cy="92" r="9" fill="var(--scene-snow)" stroke="var(--scene-ink)" strokeWidth="3" />
    <path d="M446 92 268 128" stroke="var(--scene-flag)" strokeWidth="2" strokeDasharray="7 6" />
    <path d="M262 100h9v88h-9z" fill="var(--scene-snow)" />{[106, 122, 138, 154, 170].map((y) => <path key={y} d={`M262 ${y}h9v8h-9z`} fill="var(--scene-flag)" />)}
    <Pine x={574} y={172} s={1.1} /><Pine x={600} y={168} s={1.35} /><Pine x={380} y={180} s={0.9} /></>,
  // An unfolded map with a route and a compass.
  map: <><path d="M250 206l330 8 40 14H280z" fill="var(--scene-ink)" opacity=".16" />
    <path d="M250 62l96-24v148l-96 22z" fill="var(--scene-snow)" /><path d="M346 38l98 24v148l-98-24z" fill="var(--scene-haze)" /><path d="M444 62l98-24v148l-98 24z" fill="var(--scene-snow)" /><path d="M542 38l84 22v148l-84-22z" fill="var(--scene-haze)" />
    <path d="M250 150q40-34 96-20v56l-96 22z" fill="var(--scene-water)" /><path d="M346 130q36 6 50 30t48 30v20l-98-24z" fill="var(--scene-mid)" opacity=".6" />
    <path d="M460 96q28-26 64-20m-70 44q34-30 74-24m-66 46q30-22 66-22M560 84q26 0 54 16m-54 6q28 2 54 18" stroke="var(--scene-mid)" strokeWidth="2" fill="none" />
    <path d="M280 112q34-30 66-18t60 6 58 40 78-14 52 8" stroke="var(--scene-flag)" strokeWidth="4" strokeDasharray="10 7" strokeLinecap="round" fill="none" />
    <circle cx="280" cy="112" r="6" fill="var(--scene-ink)" /><path d="M594 136c-14-16-14-34 0-34s14 18 0 34z" fill="var(--scene-flag)" /><circle cx="594" cy="114" r="4" fill="var(--scene-snow)" />
    <ellipse cx="418" cy="200" rx="36" ry="9" fill="var(--scene-ink)" opacity=".25" /><circle cx="412" cy="174" r="31" fill="var(--scene-deep)" /><circle cx="412" cy="174" r="24" fill="var(--scene-snow)" /><path d="M424 158l-7 21-10-9z" fill="var(--scene-flag)" /><path d="M400 190l7-21 10 9z" fill="var(--scene-dark)" /></>,
  // Contour lines around a summit: a chart is a map of heights.
  contours: <><path d="M190 240c10-110 110-190 230-190s200 80 220 190z" fill="var(--scene-haze)" /><path d="M244 240c14-88 84-154 178-154s160 66 176 154z" fill="var(--scene-far)" /><path d="M300 240c12-66 58-116 126-116s112 50 124 116z" fill="var(--scene-mid)" /><path d="M352 240c10-46 36-78 76-78s66 32 76 78z" fill="var(--scene-near)" /><path d="M398 240c6-26 14-42 32-42s28 16 34 42z" fill="var(--scene-deep)" />
    <path d="M190 196 268 172 326 184 398 118 446 138 520 76 640 54" stroke="var(--scene-snow)" strokeWidth="9" fill="none" strokeLinejoin="round" /><path d="M190 196 268 172 326 184 398 118 446 138 520 76 640 54" stroke="var(--scene-flag)" strokeWidth="4" fill="none" strokeLinejoin="round" /><circle cx="520" cy="76" r="8" fill="var(--scene-snow)" stroke="var(--scene-flag)" strokeWidth="4" /></>,
  // Stone steps that grow: regular buying.
  steps: <>{RANGE}
    {[0, 1, 2, 3, 4, 5].map((i) => <g key={i} transform={`translate(${220 + i * 66} ${208 - i * 22})`}><path d={`M0 0h${640 - 220 - i * 66}v${40 + i * 22}H0z`} fill={i % 2 ? "var(--scene-near)" : "var(--scene-deep)"} /><path d={`M0 0h${640 - 220 - i * 66}v7H0z`} fill="var(--scene-snow)" /><path d="M0 7h9v60H0z" fill="var(--scene-mid)" /></g>)}
    <Hiker x={452} y={142} s={1.15} /><Flag x={604} y={98} h={38} /></>,
  // Two shores and one bridge: won and dollar.
  bridge: <>{RANGE}{WATER}
    <path d="M150 240c10-40 50-62 110-62l24 62zM640 240V166c-60 0-92 26-104 74z" fill="var(--scene-deep)" /><path d="M150 240c10-40 50-62 110-62l4 12c-50 4-80 22-88 50z" fill="var(--scene-near)" />
    <path d="M236 160h372v10H236z" fill="var(--scene-ink)" /><path d="M236 156h372v5H236z" fill="var(--scene-snow)" />
    <path d="M318 80h9v124h-9zM508 80h9v124h-9z" fill="var(--scene-flag)" /><path d="M324 80h3v124h-3zM514 80h3v124h-3z" fill="var(--scene-ink)" opacity=".3" />
    <path d="M236 156q60-14 86-74 90 118 190 0 30 62 96 74" stroke="var(--scene-ink)" strokeWidth="3" fill="none" />
    {[350, 378, 406, 434, 462, 490].map((x, i) => <path key={x} d={`M${x} 156V${[114, 131, 140, 139, 129, 107][i]}`} stroke="var(--scene-ink)" strokeWidth="1.5" />)}<Pine x={206} y={194} s={1.1} /><Pine x={598} y={178} s={1} /></>,
  // A boat kept between two banks: a value kept inside its band.
  channel: <><Peak x={560} y={150} w={280} h={104} far snow /><Peak x={330} y={150} w={220} h={70} far /><path d="M0 146h640v94H0z" fill="var(--scene-water)" />
    <path d="M150 146h270q-90 14-110 38t-110 56h-50z" fill="var(--scene-near)" /><path d="M640 146H500q54 14 50 40t40 54h50z" fill="var(--scene-deep)" />
    <path d="M462 150q-22 16-34 40t-60 50" stroke="var(--scene-snow)" strokeWidth="3" strokeDasharray="10 9" fill="none" />
    <path d="M396 206h72q-8 18-22 18h-32q-14 0-18-18z" fill="var(--scene-ink)" /><path d="M432 126v78" stroke="var(--scene-ink)" strokeWidth="3" /><path d="M436 128q34 34 32 70h-32z" fill="var(--scene-snow)" /><path d="M428 138q-22 26-24 60h24z" fill="var(--scene-flag)" />
    <Pine x={300} y={172} s={1} /><Pine x={270} y={186} s={1.3} /><Pine x={594} y={180} s={1.2} /></>,
  // Fruit trees: dividends.
  orchard: <>{RANGE}{HILL}{[[366, 184, 1], [468, 178, 1.35], [580, 166, 1.1]].map(([x, y, s]) => <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
      <ellipse cx="10" cy="0" rx="34" ry="5" fill="var(--scene-ink)" opacity=".28" /><path d="M-4 0l2-30h5l3 30z" fill="var(--scene-ink)" /><path d="M-34-46a20 20 0 0 1 14-26 26 26 0 0 1 44-2 20 20 0 0 1 10 34 16 16 0 0 1-22 14h-30a18 18 0 0 1-16-20z" fill="var(--scene-dark)" /><path d="M-34-46a20 20 0 0 1 14-26 26 26 0 0 1 32-10q-26 10-20 30t-10 26a18 18 0 0 1-16-20z" fill="var(--scene-mid)" />
      {[[-18, -44], [-4, -62], [8, -42], [22, -54]].map(([cx, cy]) => <circle key={cx} cx={cx} cy={cy} r="5" fill="var(--scene-flag)" />)}</g>)}
    <path d="M404 190h28l-4 20h-20z" fill="var(--scene-ink)" /><path d="M404 190h28l-1 5h-26z" fill="var(--scene-snow)" /><circle cx="412" cy="187" r="5" fill="var(--scene-flag)" /><circle cx="423" cy="186" r="5" fill="var(--scene-flag)" /></>,
  // A lighthouse: dates to watch ahead.
  calendar: <>{RANGE}{WATER}<path d="M508 98 250 60v64z" fill="var(--scene-sun)" opacity=".45" />
    <path d="M430 240c14-44 60-62 110-62s80 20 100 34v28z" fill="var(--scene-deep)" /><path d="M430 240c14-44 60-62 110-62-20 14-34 34-36 62z" fill="var(--scene-near)" />
    <path d="M506 180l8-72h28l8 72z" fill="var(--scene-snow)" /><path d="M530 108h12l8 72h-16z" fill="var(--scene-haze)" /><path d="M511 134h34l2 20h-38z" fill="var(--scene-flag)" />
    <path d="M514 88h28v20h-28z" fill="var(--scene-sun)" /><path d="M508 106h40v5h-40z" fill="var(--scene-ink)" /><path d="M510 88l18-16 18 16z" fill="var(--scene-ink)" /><Pine x={592} y={198} s={1.1} /></>,
};

export default function SceneArt({ name, className }: { name: SceneName; className?: string }) {
  return <svg className={cn("scene-art block", className)} viewBox="150 0 490 240" preserveAspectRatio="xMaxYMax slice" aria-hidden focusable="false">{SCENES[name]}</svg>;
}
