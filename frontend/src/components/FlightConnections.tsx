import React,{useEffect,useState} from 'react';
import {geocodeLocation, type InboundFlightPlan} from '../api';
import {airlines,catalogue,clean,corridor,getBoard,ground,links,matchAirport,nearby,options,recent,type Board,type Hub,type Movement} from './flightNetwork';
import './flightConnections.css';

type Search={from:string;to:string};
type Props={query:Search;choose:(from:string,to:string)=>void;show:(p:InboundFlightPlan)=>void;road:(a:Hub,b:Hub)=>void};
type Endpoint={place?:Hub;hub:Hub;near:string;alternates:ReturnType<typeof nearby>};
type Result={origin?:Endpoint;dest:Endpoint;paths:Hub[][];partial:boolean};
const time=(stamp?:number)=>stamp?new Date(stamp*1000).toISOString().slice(11,16)+' UTC':'';
const now=()=>Date.now()/1000;
const full=(a:Hub)=>a.name+' ('+a.iata+')';
const movementName=(m:Movement)=>[m.flight,m.callsign,m.reg,m.aircraft].filter(Boolean).join(' · ')||m.icao24;
const norm=(s?:string)=>(s||'').toUpperCase().replace(/[ -]/g,'');
async function resolve(all:Hub[],q:string):Promise<Endpoint>{
  if(!q.trim())throw Error('Enter a destination airport or city.');
  const hub=matchAirport(all,q);
  if(hub)return {hub,near:'',alternates:nearby(all,hub)};
  const place=await geocodeLocation(q);
  const list=place?nearby(all,place):[];
  if(!place||!list.length)throw Error('No nearby passenger airport found for '+q+'. Try a city, airport name or IATA code.');
  return {place:{...list[0].a,...place},hub:list[0].a,near:place.name+' · about '+Math.round(list[0].d)+' km by air to the nearest listed airport',alternates:list.slice(1)};
}
function AirportActivity({a,next}:{a:Hub;next?:Hub}){
  const [board,setBoard]=useState<Board|null>();
  const [search,setSearch]=useState('');
  const [page,setPage]=useState(10);
  useEffect(()=>{
    let closed=false, timer:number,request:AbortController;
    async function update(){
      request=new AbortController();
      const timeout=setTimeout(()=>request.abort(),12000);
      const value=await getBoard(a.iata,request.signal);
      clearTimeout(timeout);
      if(closed)return;
      setBoard(value);timer=window.setTimeout(update,60000);
    }
    void update();
    return ()=>{closed=true;request.abort();clearTimeout(timer);};
  },[a.iata]);
  const t=now(), fresh=board&&recent(board.time,t), planes=board&&fresh?ground(board,t):[];
  const hits=planes.filter(m=>!norm(search)||[m.callsign,m.reg,m.icao24].some(v=>norm(v)===norm(search)));
  const flights=board&&fresh?(next?board.departures.filter(m=>m.destination?.iata===next.iata):board.arrivals):[];
  return <section className="airport-activity">
    <strong>{full(a)}</strong>
    <div>{a.city} · {a.country}</div>
    {board===undefined?'Checking airport board…':!board||!fresh?'No fresh airport board. Aircraft presence unknown.':<>
      <div className="fc-status">{planes.length?planes.length+' aircraft seen on ground':'No ground reports · presence unknown'} · {time(board.time)}</div>
      <details><summary>Check aircraft at {a.iata} · {board.arrivals.length} inbound · {board.departures.length} departures</summary>
        <input className="nav-input" placeholder="Callsign, registration or hex" aria-label={'Find aircraft at '+a.iata} value={search} onChange={e=>{setSearch(e.target.value);setPage(10);}}/>
        {hits.slice(0,page).map(m=><div key={m.icao24}>{movementName(m)} · {time(m.last_heard)}</div>)}
        {hits.length>page&&<button onClick={()=>setPage(page+20)}>Show more aircraft</button>}
        {!hits.length&&<p>No current ground match. This does not rule out an aircraft at the airport.</p>}
        <p>Ground reports cover the past five minutes. They cannot confirm boarding, aircraft assignment or seats.</p>
        <b>{next?'Reported departures toward '+next.iata:'Inbound flights'}</b>
        {!flights.length&&<div>No matching board entries.</div>}
        {flights.slice(0,12).map(m=><div key={m.icao24}>{movementName(m)} · {m.origin?.iata||'?'} → {m.destination?.iata||'?'} {m.takeoff_at?' · Takeoff '+time(m.takeoff_at):''} {m.eta?' · ETA '+time(m.eta):''}</div>)}
        <small>Routes may be inferred. Listed flights may already be airborne.</small>
      </details>
    </>}
  </section>;
}
export function FlightConnections({query,choose,show,road}:Props){
  const [result,setResult]=useState<Result>();
  const [error,setError]=useState('');
  const [filter,setFilter]=useState('');
  const [index,setIndex]=useState(0);
  const [date,setDate]=useState('');
  const [count,setCount]=useState(20);
  useEffect(()=>{
    let closed=false;
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),14000);
    setResult(undefined);setError('');setFilter('');setIndex(0);setCount(20);
    async function run(){
      const all=catalogue((await import('./airports.json')).default.rows);
      const [origin,dest]=await Promise.all([query.from&&clean(query.from)!=='all'?resolve(all,query.from):undefined,resolve(all,query.to)]);
      if(closed)return;
      const a=origin?.hub,b=dest.hub;
      if(a===b)throw Error('Choose two different airports.');
      const sig=controller.signal;
      const [depart,arrive,fromBoard,toBoard]=await Promise.all([a?links(a.iata,sig):[],links(b.iata,sig),a?getBoard(a.iata,sig):null,getBoard(b.iata,sig)]);
      if(closed)return;
      const out=new Set(depart||[]),incoming=new Set(arrive||[]);
      if(fromBoard&&recent(fromBoard.time,now()))for(const m of fromBoard.departures)if(m.destination?.iata)out.add(m.destination.iata);
      if(toBoard&&recent(toBoard.time,now()))for(const m of [...toBoard.arrivals,...toBoard.landed])if(m.origin?.iata)incoming.add(m.origin.iata);
      setResult({origin,dest,paths:options(all,a,b,out,incoming),partial:!depart||!arrive});
    }
    run().catch(e=>{if(!closed)setError(e.message);}).finally(()=>clearTimeout(timeout));
    return ()=>{closed=true;clearTimeout(timeout);controller.abort();};
  },[query]);
  if(error)return <div className="nav-error-banner">{error}</div>;
  if(!result)return <div className="nav-loading-state" role="status">Checking airport routes and traffic…</div>;
  const {origin,dest,paths}=result;
  const filtered=paths.filter(p=>!filter||p[0].country===filter);
  const path=filtered[index],hub=path?.length===3?path[1]:undefined;
  const airline=origin?.hub.iata==='BLR'&&dest.hub.iata==='FUK'?airlines.find(c=>c.hub===hub?.iata):undefined;
  const pair=path&&[path[0].iata,dest.hub.iata];
  const today=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
  return <div className="fc-results">
    {[origin,dest].map((e,i)=>e&&<div key={i}>
      <b>{i?'To':'From'} · {full(e.hub)}</b>
      {e.near&&<p>{e.near}. <br/>{e.place&&<button onClick={()=>i?road(e.hub,e.place!):road(e.place!,e.hub)}>Show road transfer</button>}</p>}
      {e.alternates.length>0&&<details><summary>Other airports near {e.near?i?query.to:query.from:e.hub.city}</summary>
        {e.alternates.map(({a,d})=><button key={a.iata} onClick={()=>choose(i?query.from:a.iata,i?a.iata:query.to)}>{full(a)} · {Math.round(d)} km straight-line</button>)}
      </details>}
    </div>)}
    {origin?<div className="fc-status">{paths.some(p=>p.length===2)?'Nonstop route listed':'No nonstop found in available data'} · {paths.filter(p=>p.length===3).length} one-stop options</div>:
      <label>Inbound routes · {paths.length} <select value={filter} onChange={e=>{setFilter(e.target.value);setIndex(0);setCount(20);}}><option value="">All countries</option>
        {Array.from(new Set(paths.map(p=>p[0].country))).sort().map(c=><option key={c}>{c}</option>)}</select></label>}
    {result.partial&&<small>Some route data could not be loaded.</small>}
    <small>Planning options from airline pages, Airport Miles traffic records and airport boards. Services may be seasonal. Check dates and connection times with the airline.</small>
    <div className="fc-options">{filtered.slice(0,count).map((p,i)=><button key={p.map(a=>a.iata).join('-')} aria-pressed={index===i} onClick={()=>setIndex(i)}>
      <b>{p.map(a=>a.iata).join(' → ')}</b> · {p.length===3?'Change in '+p[1].city:origin?'Nonstop':p[0].city}
    </button>)}</div>
    {filtered.length>count&&<button onClick={()=>setCount(count+30)}>More routes</button>}
    {!path&&<><p>No route found in this coverage. Try a nearby airport or check the airline.</p>{origin&&<AirportActivity key={origin.hub.iata} a={origin.hub} next={dest.hub}/>}<AirportActivity key={dest.hub.iata} a={dest.hub}/></>}
    {path&&<>
      <button className="flight-view-globe-btn" onClick={()=>show(corridor(path))}>Show {path.map(a=>a.iata).join(' → ')} on 3D globe</button>
      {hub&&<b>Leg 1 · {path[0].iata} → {hub.iata}<br/>Leg 2 · {hub.iata} → {dest.hub.iata}</b>}
      {airline&&<a href={airline.url} target="_blank" rel="noreferrer">Check {airline.name} flights ↗</a>}
      {path.map((a,i)=><div className="fc-leg" key={a.iata}>
        <span>{i===0?'DEPARTURE':i===path.length-1?'ARRIVAL':'CHANGE PLANES'}</span>
        <AirportActivity a={a} next={path[i+1]}/>
        {i===1&&hub&&<div className="fc-transfer">
          <b>Change at {a.name}</b>
          <p>After {path[0].iata} → {a.iata}, follow Flight Connections. Check the board for the terminal and gate to {dest.hub.city} ({dest.hub.iata}). If you need a boarding pass, ask the transfer desk.</p>
          <p>Confirm baggage through-check and minimum connection time. Separate tickets may require immigration, bag collection and check-in again.</p>
          {a.iata==='SIN'&&<a href="https://www.changiairport.com/in/en/fly/transit-guide.html" target="_blank" rel="noreferrer">Changi transfer guide ↗</a>}
        </div>}
      </div>)}
      <label>Check travel date <input type="date" min={today} value={date} onChange={e=>setDate(e.target.value)}/></label>
      <a target="_blank" rel="noreferrer" href={'https://www.google.com/travel/flights?q='+encodeURIComponent('Flights from '+pair[0]+' to '+pair[1]+(hub?' via '+hub.iata:' nonstop')+(date?' on '+date:''))}>Check schedules, seats and fares ↗</a>
      <small>Availability is unconfirmed until you check the carrier. Date applies to the external search only.</small>
    </>}
    <small>Airport data · <a target="_blank" rel="noreferrer" href="https://airportmiles.com/api/">Airport Miles</a> · <a target="_blank" rel="noreferrer" href="https://planedata.io/docs/api">planedata.io feeders</a> · © The OpenSky Network</small>
  </div>;
}
