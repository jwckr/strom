import * as THREE from 'three'
import { baseOnly } from '../pack'
import {loadSurface} from './blocks'
import {offset,type Section,type XYZ} from './path'

/** One indexed buffer per surface, including UV scale in real metres. */
export class Surface {
  private coords:number[]=[]
  private uv:number[]=[]
  private indices:number[]=[]
  private colors:number[]=[]
  constructor(private repeat=1) {}

  private face(a:XYZ,b:XYZ,c:XYZ,d:XYZ,tint:number,tintEnd:number) {
    const index=this.coords.length/3
    for(const point of [a,b,c,d]) this.coords.push(point.x,point.y,point.z)
    this.indices.push(index,index+1,index+2,index+2,index+3,index)
    this.colors.push(tint,tint,tint,tint,tint,tint,tintEnd,tintEnd,tintEnd,tintEnd,tintEnd,tintEnd)
  }

  quad(a:XYZ,b:XYZ,c:XYZ,d:XYZ, u:number,v:number, width:number,length:number, tint=1,tintEnd=tint) {
    this.face(a,b,c,d,tint,tintEnd)
    const s=1/this.repeat
    this.uv.push(u*s,v*s,(u+width)*s,v*s,(u+width)*s,(v+length)*s,u*s,(v+length)*s)
  }

  /** Vertical pairs at each station. Level courses even when either edge slopes. */
  vertical(a:XYZ,b:XYZ,c:XYZ,d:XYZ,from:number,to:number,tint=1) {
    this.face(a,b,c,d,tint,tint)
    const s=1/this.repeat
    this.uv.push(from*s,a.y*s,from*s,b.y*s,to*s,c.y*s,to*s,d.y*s)
  }

  strip(a: Section,b: Section,left:number,right:number,h=0,farHeight=h,tint=1,tintEnd=tint){
    this.quad(offset(a,left,h),offset(a,right,farHeight),offset(b,right,farHeight),offset(b,left,h),
      left,a.distance,Math.hypot(right-left,farHeight-h),b.distance-a.distance,tint,tintEnd)
  }

  build(root:THREE.Object3D,material:THREE.Material,name:string,cast=false){
    if (!this.coords.length) return
    const geometry=new THREE.BufferGeometry()
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(this.coords,3))
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute(this.uv,2))
    geometry.setAttribute('color',new THREE.Float32BufferAttribute(this.colors,3))
    geometry.setIndex(this.indices)
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const result=new THREE.Mesh(geometry,material)
    result.name=name
    result.castShadow=cast
    result.receiveShadow=true
    root.add(result)
    return result
  }
}

/** Street furniture, batched into draw calls by prototype and by river segment. */
export class StreetObjects {
  private readonly models=new Map<string, {geometry:THREE.BufferGeometry;matrices:THREE.Matrix4[];colors:THREE.Color[]}>()
  private readonly transform=new THREE.Object3D()
  private readonly vertical=new THREE.Vector3(0,1,0)
  private readonly axis=new THREE.Vector3()
  private add(name:string,geometry:()=>THREE.BufferGeometry,color:THREE.ColorRepresentation){
    let table=this.models.get(name)
    if(!table) {
      table={geometry:geometry(),matrices:[],colors:[]}
      this.models.set(name,table)
    }
    this.transform.updateMatrix()
    table.matrices.push(this.transform.matrix.clone())
    table.colors.push(new THREE.Color(color))
  }

  box(pos:XYZ,w:number,h:number,l:number,angle:number,color:THREE.ColorRepresentation) {
    this.transform.position.copy(pos)
    this.transform.rotation.set(0,angle,0)
    this.transform.scale.set(w,h,l)
    this.add('Box',()=>new THREE.BoxGeometry(),color)
  }

  globe(pos:XYZ,radius:number,color:THREE.ColorRepresentation){
    this.transform.position.copy(pos)
    this.transform.rotation.set(0,0,0)
    this.transform.scale.setScalar(radius)
    this.add('Kugel',()=>new THREE.SphereGeometry(1,10,7),color)
  }

  cone(pos:XYZ,height:number,radius:number,top:number,angle:number,color:THREE.ColorRepresentation,segments=8){
    this.transform.position.copy(pos)
    this.transform.rotation.set(0,angle,0)
    this.transform.scale.set(radius,height,radius)
    const relative=top/radius
    this.add('Kegel'+relative+'-'+segments,()=>new THREE.CylinderGeometry(relative,1,1,segments),color)
  }

  beam(a:XYZ,b:XYZ,radius:number,color:THREE.ColorRepresentation, round=true){
    this.transform.position.copy(a).lerp(b,.5)
    this.axis.subVectors(b,a)
    const length=this.axis.length()
    this.transform.scale.set(radius,length,radius)
    this.transform.quaternion.setFromUnitVectors(this.vertical,this.axis.normalize())
    if(round)this.add('Rohr',()=>new THREE.CylinderGeometry(1,1,1,8),color)
    else this.add('Stab',()=>new THREE.BoxGeometry(2,1,2),color)
  }

  build(root:THREE.Group,material:THREE.Material,shadows=true){
    for(const [kind,{geometry,matrices,colors}] of this.models) {
      const mesh=new THREE.InstancedMesh(geometry,material,matrices.length)
      mesh.name='Ufer · '+kind
      for(let i=0;i<matrices.length;i++) {
        mesh.setMatrixAt(i,matrices[i])
        mesh.setColorAt(i,colors[i])
      }
      mesh.castShadow=shadows
      mesh.receiveShadow=true
      mesh.computeBoundingSphere()
      root.add(mesh)
    }
    this.models.clear()
  }
}

export function disposeGroup(group:THREE.Group) {
  const resources=new Set<{dispose():void}>()
  group.traverse(mesh=>{
    if (!(mesh instanceof THREE.Mesh))return
    resources.add(mesh.geometry)
    if(mesh instanceof THREE.InstancedMesh) resources.add(mesh)
    for(const material of [mesh.material].flat()) {
      resources.add(material)
      for (const texture of Object.values(material)) if(texture instanceof THREE.Texture)resources.add(texture)
    }
  })
  for(const item of resources)item.dispose()
  group.removeFromParent()
  group.clear()
}

export function surfaceMaterial(
  name: string,
  color: number,
  manager?: THREE.LoadingManager,
  roughness = 0.91,
) {
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness,
    vertexColors: true,
    side: THREE.DoubleSide,
  })
  if (name) {
    const tint = () => {
      const fallback: Record<string, number> = {
        lane: 0x565960,
        paving: 0xc2b7a4,
        grass: 0x8e9a5d,
        stone: 0x8b8579,
      }
      material.color.multiply(new THREE.Color(fallback[name] ?? 0xaaaaaa))
    }
    if (baseOnly) tint()
    else
      new THREE.TextureLoader(manager).load(
        '/materials/' + name + '.jpg',
        (map) => {
          map.wrapS = map.wrapT = THREE.RepeatWrapping
          map.colorSpace = THREE.SRGBColorSpace
          map.anisotropy = 8
          material.map = map
          material.needsUpdate = true
        },
        undefined,
        tint,
      )
  }
  return material
}

type BakedAsset = 'asphalt' | 'basalt' | 'setts' | 'masonry'

export function bakedSurface(asset: BakedAsset, strength: number, manager?: THREE.LoadingManager, color = 0xffffff) {
  return bakedVariants(asset, manager, [strength, color])[0]
}

/** Variants in one disposal group share one upload. Tint and relief belong to
 * the material, and each mesh already carries its own repeat in its UVs. */
export function bakedVariants(
  asset: BakedAsset,
  manager: THREE.LoadingManager | undefined,
  ...variants: [strength: number, color?: number][]
) {
  const materials = variants.map(([strength, color = 0xffffff]) =>
    new THREE.MeshStandardMaterial({
      roughness: 0.89,
      vertexColors: true,
      side: THREE.DoubleSide,
      normalScale: new THREE.Vector2(strength, strength),
      color,
    }),
  )
  const tint = () => {
    const base = { asphalt: 0x5e5e5d, basalt: 0x666d77, setts: 0x868179, masonry: 0x89857d }
    const color = new THREE.Color(base[asset])
    for (const mat of materials) mat.color.multiply(color)
  }
  if (baseOnly) {
    tint()
    return materials
  }
  const loader = new THREE.TextureLoader(manager)
  for (const normal of [false, true]) {
    const path = '/quay/' + asset + (normal ? '-normal' : '')
    const apply = (map: THREE.Texture) => {
      map.wrapS = map.wrapT = THREE.RepeatWrapping
      map.anisotropy = normal ? 4 : 8
      if (!normal) map.colorSpace = THREE.SRGBColorSpace
      for (const mat of materials) {
        if (normal) mat.normalMap = map
        else mat.map = map
        mat.needsUpdate = true
      }
    }
    loadSurface(manager, path, normal, apply, () =>
      loader.load(path + '.webp', apply, undefined, normal ? undefined : tint),
    )
  }
  return materials
}
