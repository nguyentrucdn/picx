import { forwardRef, useState } from 'react'

export const VideoPlayer = forwardRef<HTMLVideoElement, { id: number }>(function VideoPlayer({ id }, ref) {
  const [failed, setFailed] = useState(false)
  if (failed)
    return (
      <div className="viewer-msg">
        <p>This video format can’t be played here.</p>
        <button className="primary" onClick={() => window.picx.openExternal(id)}>
          Open in default player
        </button>
      </div>
    )
  return (
    <video
      ref={ref}
      key={id}
      className="viewer-video"
      src={`picx://original/${id}`}
      controls
      autoPlay
      onError={() => setFailed(true)}
    />
  )
})
