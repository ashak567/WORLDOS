import type { AirportSummary, InboundFlightPlan } from '../api';

export type Hub = AirportSummary & { metro:string; large:boolean };
export type Movement = { icao24:string; reg?:string; callsign?:string; flight?:string; aircraft?:string;
  origin?:{iata:string}; destination?:{iata:string}; takeoff_at?:number; eta?:number; last_heard?:number; position_estimated?:boolean };
export type Board = { time:number; airport:{iata:string}; on_ground:Movement[]; arrivals:Movement[]; departures:Movement[]; landed:Movement[] };
export const clean = (q:string) => q.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
export function catalogue(rows:(string|number)[][]):Hub[] {
  return rows.map(([iata,icao,name,city,country,metro,size,lat,lon]) => ({
    iata:String(iata),icao:String(icao),name:String(name),city:String(city),country:String(country),
    metro:String(metro),large:size==='large',latitude:+lat,longitude:+lon
  }));
}
const aliases:Record<string,string> = { bangalore:'BLR',bengaluru:'BLR',delhi:'DEL',bombay:'BOM',madras:'MAA',
  tokyo:'HND',osaka:'KIX',london:'LHR','new york':'JFK',paris:'CDG',rome:'FCO',bangkok:'BKK',seoul:'ICN',singapore:'SIN',dubai:'DXB' };
export function matchAirport(all:Hub[],value:string) {
  const q=clean(value), code=Object.hasOwn(aliases,q)?aliases[q]:q.toUpperCase();
  if (!q) return;
  const exact=all.find(a=>a.iata===code||a.icao===code);
  if(exact)return exact;
  const hits=all.filter(a=>a.metro===code||clean(a.city)===q||clean(a.name)===q);
  return hits.find(a=>a.large)??hits[0];
}
type Point = Pick<Hub,'latitude'|'longitude'>;
export function km(a:Point,b:Point) {
  const rad=Math.PI/180;
  return 12742*Math.asin(Math.min(1,Math.sqrt(Math.sin((a.latitude-b.latitude)*rad/2)**2+
    Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin((a.longitude-b.longitude)*rad/2)**2)));
}
export function nearby(all:Hub[],point:Point) {
  return all.map(a=>({a,d:km(a,point)})).filter(x=>x.d>0.2&&x.d<300).sort((a,b)=>a.d-b.d).slice(0,4);
}
export const airlines = [
  { hub:'SIN',name:'Singapore Airlines',url:'https://www.singaporeair.com/sg/en/plan-travel/destinations/flights-from-bengaluru-to-fukuoka/' },
  { hub:'HKG',name:'Cathay Pacific',url:'https://flights.cathaypacific.com/destinations/en_IN/flights-from-bengaluru-bangalore-to-fukuoka' },
];
export function options(all:Hub[],from:Hub|undefined,to:Hub,out:Set<string>,incoming:Set<string>) {
  const byCode = new Map(all.map(a=>[a.iata,a]));
  if(!from) return all.filter(a=>incoming.has(a.iata)&&a!==to).map(a=>[a,to]).sort((a,b)=>a[0].city.localeCompare(b[0].city));
  const hubs=all.filter(h=>out.has(h.iata)&&incoming.has(h.iata)&&h!==from&&h!==to)
    .filter(h=>km(from,h)+km(h,to)<km(from,to)*1.8+500)
    .sort((a,b)=>(km(from,a)+km(a,to))-(km(from,b)+km(b,to)));
  const published=from.iata==='BLR'&&to.iata==='FUK'?airlines.map(c=>byCode.get(c.hub)).filter((h):h is Hub=>!!h):[];
  const paths:Hub[][]=out.has(to.iata)||incoming.has(from.iata)?[[from,to]]:[];
  for(const h of new Set([...published,...hubs])) paths.push([from,h,to]);
  return paths.slice(0,8);
}
export function corridor(path:Hub[]):InboundFlightPlan & {transfer?:Hub} {
  const a=path[0],b=path[path.length-1],label=path.map(h=>h.iata).join(' → ');
  const waypoints:[number,number,number][]=[];
  let distance=0;
  for(let i=1;i<path.length;i++){
    const s=path[i-1],t=path[i];distance+=km(s,t);
    if(i===1)waypoints.push([s.longitude,s.latitude,100]);
    // Interpolate each leg on the sphere, descending at every change of planes.
    const vector=(a:Hub)=>{
      const x=a.longitude*Math.PI/180,y=a.latitude*Math.PI/180;
      return [Math.cos(y)*Math.cos(x),Math.cos(y)*Math.sin(x),Math.sin(y)];
    };
    const u=vector(s),v=vector(t),angle=km(s,t)/6371;
    for(let j=1;j<32&&Math.sin(angle)>1e-7;j++){
      const f=j/32;
      const [x,y,z]=u.map((n,k)=>n*Math.sin((1-f)*angle)+v[k]*Math.sin(f*angle));
      waypoints.push([Math.atan2(y,x)*180/Math.PI,Math.atan2(z,Math.hypot(x,y))*180/Math.PI,11000*Math.sin(f*Math.PI)]);
    }
    waypoints.push([t.longitude,t.latitude,100]);
  }
  return {flight_id:'route-'+label,flight_number:label,airline:'Route preview',airline_code:'',
    origin_country:a.country,origin_country_code:a.country,origin_city:a.city,origin_airport:a,
    destination_city:b.city,destination_airport:b,aircraft_type:'',departure_time_schedule:'',
    duration_hours:0,duration_formatted:'',distance_km:Math.round(distance),frequency:'',is_direct:path.length===2,
    waypoints_3d:waypoints,transfer:path.length===3?path[1]:undefined};
}
export function recent(t:number|undefined,now:number) {
  return typeof t==='number' && t<=now+30 && now-t<=300;
}
export function ground(board:Board,now:number) {
  if(!recent(board.time,now))return [];
  return board.on_ground.filter(m=>recent(m.last_heard,now)&&!m.position_estimated&&
    !['TWR','GND','VEH','SHIP'].includes(m.aircraft||''));
}
const boards=new Map<string,Board>();
export async function getBoard(code:string,signal:AbortSignal):Promise<Board|null>{
  try{
    const cached=boards.get(code);
    if(cached&&Date.now()/1000-cached.time<40)return cached;
    const r=await fetch('https://planedata.io/api/airports/'+code+'/board',{signal,referrerPolicy:'no-referrer'});
    if(!r.ok)return null;
    const b=await r.json();
    if(b.airport?.iata!==code||![b.on_ground,b.arrivals,b.departures,b.landed].every(Array.isArray))return null;
    if(boards.size>30)boards.clear();
    boards.set(code,b);
    return b;
  }catch{return null;}
}
export async function links(code:string,signal:AbortSignal):Promise<string[]|null>{
  try{
    const r=await fetch('https://airportmiles.com/api/v1/airports/'+code.toLowerCase()+'.json',{signal});
    if(!r.ok)return null;
    const d=await r.json();
    return d.airport?.iata===code?d.routes.map((v:{to:Hub})=>v.to.iata):null;
  }catch{return null;}
}
