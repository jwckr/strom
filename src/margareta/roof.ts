import type { Wall } from '../twin/relief'

// The atlas merges shadow, sky and dormer cheeks on these foreshortened
// pitches. Follow the measured ridge in the local frame of the eaves.
// The dormers already project through the slope in the underlying LoD2 mesh.
export function pitch(
  w: Wall,
  eaves: number,
  left: number,
  right: number,
  ridge: number,
  run: number,
  valley = 0,
) {
  const courses = Math.ceil((ridge - eaves) / 0.31)
  function point(t: number, end: boolean): [number, number, number] {
    // A neighbouring wing can cut into the hip before it meets the ridge.
    const from = Math.max(0, (run * t - valley) / (run - valley))
    return [
      end ? w.width + (right - w.width) * t : left * from,
      eaves + 0.045 + (ridge - eaves) * t,
      -run * t,
    ]
  }
  for (let i = 0; i < courses; i++) {
    const t = i / courses,
      u = (i + 1) / courses
    const a = point(t, false),
      b = point(t, true),
      c = point(u, true),
      d = point(u, false)
    if (i === courses - 1 && left === right) {
      // Split the triangular hip at the midpoint of the last course.
      w.quad([(a[0] + b[0]) / 2, a[1], a[2]], b, c, a, 0x55545a)
    } else w.quad(a, b, c, d, 0x55545a, 0, 0.84)
  }
}
