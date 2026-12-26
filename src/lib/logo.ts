// The event's mark: a lit stage seen from the seats. Used as the browser tab
// icon and inside Razorpay's payment window.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 64 64">
<rect width="64" height="64" rx="12" fill="#141a4a"/>
<path d="M22 20h20l14 30H8z" fill="#ffc247" opacity=".28"/>
<rect x="16" y="11" width="32" height="10" rx="3" fill="#ffc247"/>
<g fill="#b9c2ff"><rect x="10" y="30" width="12" height="9" rx="3"/><rect x="42" y="30" width="12" height="9" rx="3"/>
<rect x="10" y="43" width="12" height="9" rx="3"/><rect x="26" y="43" width="12" height="9" rx="3"/><rect x="42" y="43" width="12" height="9" rx="3"/></g>
<rect x="26" y="30" width="12" height="9" rx="3" fill="#ffc247"/></svg>`

export const logoSvg = `data:image/svg+xml,${encodeURIComponent(svg)}`

/** Razorpay's window is on another site, so the picture is sent to it whole.
 *  Paying must never wait for or fail because of a picture. */
export async function logoPng(): Promise<string | undefined> {
  try {
    const img = new Image()
    img.src = logoSvg
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    canvas.getContext('2d')!.drawImage(img, 0, 0, 256, 256)
    return canvas.toDataURL('image/png')
  } catch { return undefined }
}
