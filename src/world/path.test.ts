import {describe, expect, it} from 'vitest'
import {offset,Path} from './path'

const square = [{x:0,y:0,z:0},{x:0,y:0,z:100},{x:100,y:0,z:100},{x:100,y:0,z:0}]
describe('Route distance coordinates',()=>{
  it('wraps camera, wheel and HUD positions over consecutive laps',()=>{
    const loop=new Path(square)
    expect(loop.length).toBe(400)
    expect(loop.position(-10)).toEqual(loop.position(790))
    expect(loop.at(400)).toMatchObject({x:0,y:0,z:0})
    expect(loop.project({x:15,z:98})).toEqual({distance:115,separation:2})
    expect(offset(loop.at(45),2,3)).toEqual({x:-2,y:3,z:45})
  })
  it('clamps open paths and measures grade from the horizontal',()=>{
    const path=new Path([square[0],{...square[1],y:5}],false)
    expect(path.position(-2)).toEqual(square[0])
    expect(path.position(500).y).toBe(5)
    expect(path.grade(50)).toBeCloseTo(5,5)
  })
  it('rides a smooth curve through the surveyed points of open and closed paths',()=>{
    const ring=(n:number,closed:boolean)=>new Path(Array.from({length:n},(_,i)=>{
      const t=i/50*2*Math.PI
      return {x:32*Math.cos(t),y:0,z:32*Math.sin(t)}
    }),closed)
    const loop=ring(50,true), arc=ring(26,false)
    for(let s=0;s<=2*loop.length;s+=.37) {
      const p=loop.ride(s,3.8)
      expect(Math.hypot(p.x,p.z)).toBeCloseTo(32,2)
      expect(Math.abs(p.x*p.dx+p.z*p.dz)/32).toBeLessThan(.002)
    }
    for(let s=5;s<arc.length-5;s+=.37) expect(Math.hypot(arc.ride(s).x,arc.ride(s).z)).toBeCloseTo(32,2)
    for(const [s,end] of [[-4,arc.points[0]],[arc.length,arc.points[25]]] as const)
      expect(Math.hypot(arc.ride(s).x-end.x,arc.ride(s).z-end.z)).toBeLessThan(1e-9)
    const line=new Path([square[0],{...square[1],y:5}],false)
    expect(line.ride(30)).toEqual(line.at(30))
  })
})
