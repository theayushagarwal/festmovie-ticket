import { useEffect, useRef, useState } from 'react'

/** Reads QR codes from the camera and reports each new code once. onCode returns false to be asked again. */
export function Scanner({ onCode }: { onCode: (code: string) => false | void }) {
  const video = useRef<HTMLVideoElement>(null)
  const report = useRef(onCode)
  report.current = onCode
  const [error, setError] = useState('')

  useEffect(() => {
    let scanner: import('qr-scanner').default | undefined
    let gone = false
    let last = { code: '', at: 0 }
    void import('qr-scanner').then(async ({ default: QrScanner }) => {
      if (gone || !video.current) return
      scanner = new QrScanner(video.current, ({ data }) => {
        // The camera sees the same code many times a second.
        if (data === last.code && Date.now() - last.at < 4000) { last.at = Date.now(); return }
        if (report.current(data) !== false) last = { code: data, at: Date.now() }
      }, { preferredCamera: 'environment', highlightScanRegion: true, returnDetailedScanResult: true })
      await scanner.start()
      if (gone) scanner.destroy()
    }).catch(() => setError('The camera is not available. Allow camera access, or check people in from the list below.'))
    return () => { gone = true; scanner?.destroy() }
  }, [])

  return error
    ? <p role="alert" className="problem">{error}</p>
    : <video ref={video} muted playsInline className="aspect-square w-full rounded-2xl bg-hall object-cover" />
}
