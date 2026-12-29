import {quayProfile} from '../terrain'
import {plantKaiserufer} from '../kaiserufer/planting'
import {createTrees,type Plant} from '../trees'
import {fork} from '../trees/forms'
import {type Circuit,riverEast,riverWest} from './course'
import {Path,clamp,offset,seeded,type XYZ} from './path'
import {segments} from './fallback/segments'
import {promenadeClear} from '../golzheim'

export function plantBanks(course:Circuit,ground:(x:number,z:number)=>number) {
  const rand=seeded(167)
  const plants:Plant[]=[]
  const crossings=course.geography.bridges.map(b=>new Path(b.points,false))
  const water=[...course.geography.eastBank,...course.geography.westBank.slice().reverse()]
  // At most 22 m tall here. Bound the two 3D crowns including the
  // 1.16 horizontal scale, fixed lean and wind, with 3.1 m to the line.
  const nearby = segments(course.points, 19)
  const paved = promenadeClear(course, ground)
  // Keep the avenue in the approach. One tree from the fallback seed row
  // would grow directly through the tip of the Parlamentsufer crane.
  const craneTip = offset(course.at(1285), 7.8)
  function obstructs({x,y,z,height,kind}: Plant) {
    const radius = height * (kind === 'plane' ? .67 : .21)
    const crownBase = kind === 'plane' ? Math.max(2.9, height * fork) : 0
    for (const {a,dx,dy,dz,inv} of nearby(x,z)) {
      const t = clamp(((x-a.x)*dx + (z-a.z)*dz)*inv,0,1)
      const d2 = (x-a.x-t*dx)**2 + (z-a.z-t*dz)**2
      if (d2 < (kind==='bush' ? 4.2 : 4.7)**2) return true
      // An elevated edge can intersect the crown even when a lower
      // part of the course is closer in plan. Keep the deck underside clear.
      if (kind==='bush' || d2 > (radius + 3.1)**2) continue
      if (y + height < a.y + Math.min(0,dy) - .55) continue
      if (y + crownBase > a.y + Math.max(0,dy) + 2.25) continue
      return true
    }
    return false
  }
  function add(p:XYZ,height:number,kind:Plant['kind']) {
    const {x,z}=p
    if ((x-craneTip.x)**2 + (z-craneTip.z)**2 < 5**2) return
    let river=false
    for (let i=0, j=water.length-1; i<water.length; j=i++) {
      const a=water[i],b=water[j]
      if((a.z>z)!==(b.z>z) && x<(b.x-a.x)*(z-a.z)/(b.z-a.z)+a.x)river=!river
    }
    if (river || paved(x,z)) return
    if(crossings.some(bridge=>bridge.project(p).separation<21))return
    const y=ground(x,z)
    if(y<.55)return
    if(course.geography.landmarks.some(l=>(l.point.x-p.x)**2+(l.point.z-p.z)**2<18**2))return
    const plant = {x,y:y-.26,z,height,kind}
    if (!obstructs(plant)) plants.push(plant)
  }

  for(const p of course.sections(12)) {
    if(course.viaduct(p.distance))continue
    if(course.werft(p.distance)){
      const profile=quayProfile(p.z)
      if(p.z<252||p.z>345) {
        add(offset(p,-profile.offset-5.8),8+rand()*1.7,'plane')
        add(offset(p,-profile.offset-11.9),8+rand()*2.9,'plane')
      }
    } else if(course.quayside(p.distance)){
      // Preserve the long view south to the tower. The plane trees line the inner quay.
      add(offset(p,-7.2,0),12.8+rand()*2.9,'plane')
      if (p.z>0&&p.z<915) add(offset(p,-16,0),13+rand()*4,'plane')
    } else {
      const park=p.distance>course.length-2275
      const meadow=p.distance>3450&&p.distance<course.length-3490
      if(rand()<(park?.85:meadow?.46:.68)) {
        const right=park?-1:rand()>.58?-1:1
        add(offset(p,right*(5.6+rand()*7),0,rand()*3),10+rand()*8,rand()<.25?'poplar':'plane')
      }
      if(park||meadow){
        for(let i=0;i<5;i++){
          const side=rand()<.65?-1:1
          const t=offset(p,side*(15+rand()*110),0,rand()*45-20)
          add(t,10+rand()*12,rand()>.22?'plane':'poplar')
          if(rand()<.4)add({...t,x:t.x+3.1},1.6+rand(),'bush')
        }
        if(rand()<.74) {
          const side=rand()>.6?-1:1
          for(let j=0;j<3;j++)add(offset(p,side*(5.4+rand()*1.7),0,j*1.7),1+rand()*1.3,'bush')
        }
      }
    }
  }
  for(const bank of [riverEast,riverWest]){
    const sign=bank===riverWest?1:-1
    for(const p of bank.sections(13,16)){
      if(p.x < -2600)continue
      if(bank===riverEast && p.z>-740 && p.z<1540)continue
      // The opposite bank should read as overlapping copses and open meadows.
      if(bank===riverWest && p.z>-270 && p.z<585 && p.x>-900 && rand()<.73)continue
      for(let j=0;j<3;j++){
        add(offset(p,sign*(18+rand()*95),0,rand()*13),9+rand()*10,rand()<.23?'poplar':'plane')
      }
    }
  }
  return createTrees(plantKaiserufer(plants,ground))
}
