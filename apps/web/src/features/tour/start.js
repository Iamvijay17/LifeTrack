// A tour can be started from places that know nothing about tours: the profile menu, a toast, the settings card. The tours themselves arrive a moment after
// the page (AfterFirstPaint); one that is asked for before that begins as soon as they are here.
let starter = null
let waiting = null
export const startTour = (key) => {
  if (starter) starter(key)
  else waiting = key
}
/** For the component that runs the tours. Returns the way to leave again, as an effect needs it. */
export const onStartTour = (start) => {
  starter = start
  if (waiting) start(waiting)
  waiting = null
  return () => {
    if (starter === start) starter = null
  }
}
