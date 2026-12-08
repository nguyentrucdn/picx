/** A Live Photo's badge (click or L), and its clip over the photo while it plays. */
export function LivePhoto(props: {
  src: string
  playing: boolean
  onPlay(): void
  onDone(failed?: boolean): void
  turned?: number
}): React.JSX.Element {
  return (
    <>
      {props.playing && (
        <video
          className={`live-clip ${(props.turned ?? 0) % 2 ? 'sideways' : ''}`}
          data-testid="live-clip"
          src={props.src}
          autoPlay
          style={{ transform: `rotate(${(props.turned ?? 0) * 90}deg)` }}
          onEnded={() => props.onDone()}
          onError={() => props.onDone(true)}
        />
      )}
      <button className={`live-badge ${props.playing ? 'active' : ''}`} title="Play the Live Photo (L)" onClick={() => (props.playing ? props.onDone() : props.onPlay())}>
        ◉ LIVE
      </button>
    </>
  )
}
