import { useAudioWaveform } from "./useAudioWaveform";

type MicButtonProps = {
  recording: boolean;
  state: string;
  onClick: () => void;
};

export function MicButton({ recording, state, onClick }: MicButtonProps) {
  const bars = useAudioWaveform(recording);

  return (
    <div className="mic-area">
      <button
        className={`mic-button ${recording ? "mic-active" : ""}`}
        onClick={onClick}
        title={recording ? "Parar gravacao" : "Iniciar gravacao"}
      >
        {recording && <div className="mic-pulse" />}
        <svg
          className="mic-icon"
          viewBox="0 0 24 24"
          width="28"
          height="28"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {recording ? (
            /* Stop icon (square) when recording */
            <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />
          ) : (
            /* Mic icon when idle */
            <>
              <rect x="9" y="1" width="6" height="14" rx="3" />
              <path d="M5 10a7 7 0 0 0 14 0" />
              <line x1="12" y1="17" x2="12" y2="21" />
              <line x1="8" y1="21" x2="16" y2="21" />
            </>
          )}
        </svg>
      </button>

      <div className="waveform">
        {bars.map((amplitude, i) => (
          <div
            key={i}
            className="waveform-bar"
            style={{
              height: `${Math.max(4, amplitude * 40)}px`,
              opacity: recording ? 0.6 + amplitude * 0.4 : 0.2
            }}
          />
        ))}
      </div>

      <span className="mic-state">
        {state === "recording" && "Gravando..."}
        {(state === "idle" || state === "stopped") && "Clique para gravar"}
        {state === "paused" && "Pausado"}
      </span>
    </div>
  );
}
