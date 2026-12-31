import { createRoot } from 'react-dom/client'
import App from './ui/App'
import { Workout } from './training/session'
import './ui/app.css'
import './ui/type.css'

const ride = new Workout()
if (import.meta.env.DEV) {
  const params = new URLSearchParams(location.search)
  if (params.has('seentour')) ride.profile = { ...ride.profile, route: 'seentour' }
  if (params.has('haxterberg')) ride.profile = { ...ride.profile, route: 'haxterberg' }
  if (params.has('grafenberg')) ride.profile = { ...ride.profile, route: 'grafenberg' }
  if (params.has('havel')) ride.profile = { ...ride.profile, route: 'havel' }
  if (params.has('long')) ride.profile = { ...ride.profile, route: 'long' }
  if (params.has('north')) ride.profile = { ...ride.profile, route: 'north' }
  if (params.has('evening')) ride.profile = { ...ride.profile, light: 'sunset', autoLight: false }
  if (params.has('dusk')) ride.profile = { ...ride.profile, light: 'dusk', autoLight: false }
  if (params.has('red') || params.has('yellow')) {
    ride.profile = {
      ...ride.profile,
      rider: { ...ride.profile.rider, kit: params.has('red') ? 'rhein' : 'leader' },
    }
  }
  if (params.has('at') || params.has('north')) ride.previewAt(Number(params.get('at') || 0))
}
const root = createRoot(document.getElementById('root')!)
root.render(<App ride={ride} />)
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    root.unmount()
    ride.dispose()
  })
