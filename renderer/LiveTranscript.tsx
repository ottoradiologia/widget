import { useEffect, useRef } from "react";

type LiveTranscriptProps = {
  finalText: string;
  partialText: string;
};

export function LiveTranscript({ finalText, partialText }: LiveTranscriptProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [finalText, partialText]);

  const hasContent = finalText || partialText;

  return (
    <div className="transcript-container" ref={containerRef}>
      {!hasContent && (
        <span className="transcript-placeholder">
          Fale algo...
        </span>
      )}
      {finalText && (
        <span className="transcript-final">{finalText}</span>
      )}
      {partialText && (
        <span className="transcript-partial">
          {finalText ? " " : ""}{partialText}
        </span>
      )}
    </div>
  );
}
