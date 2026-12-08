import { forwardRef, useState } from 'react'

export const VideoPlayer = forwardRef<HTMLVideoElement, { src: string; openElsewhere(): void }>(function VideoPlayer({ src, openElsewhere }, ref) {
  const [failed, setFailed] = useState(false)
  if (failed)
    return (
      <div className="viewer-msg">
        <p>This video format can’t be played here.</p>
        <button className="primary" onClick={openElsewhere}>
          Open in another app
        </button>
      </div>
    )
  return (
    <video
      ref={ref}
      key={src}
      className="viewer-video"
      src={src}
      crossOrigin="anonymous" // frames can be saved as photos
      controls
      autoPlay
      onError={() => setFailed(true)}
    />
  )
})
