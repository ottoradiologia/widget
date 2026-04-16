import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { MicrophoneSource } from "@soniox/client";
import { useRadiologyRecording, type RadiologyTranscriptSnapshot } from "@soniox-lab/index";
import { finalizeMedicalDictationPtBr } from "@soniox-lab/punctuation";
import { useAudioWaveform } from "./useAudioWaveform";
import { SettingsPanel } from "./SettingsPanel";
import logoUrl from "./assets/logo.png";
import beepUrl from "./assets/beep.mp3";

export function WidgetApp() {
  const [snapshot, setSnapshot] = useState<RadiologyTranscriptSnapshot | null>(null);
  const [copied, setCopied] = useState(false);
  const [startRequested, setStartRequested] = useState(false);
  const [hasEverRecorded, setHasEverRecorded] = useState(false);
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null); // null = loading
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [setupError, setSetupError] = useState("");
  const [audioDeviceId, setAudioDeviceId] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [mode, setMode] = useState<"radiologia" | "geral">("radiologia");
  const [widgetOpacity, setWidgetOpacity] = useState(0.78);
  const [liveTypingEnabled, setLiveTypingEnabled] = useState(false);
  const snapshotRef = useRef<RadiologyTranscriptSnapshot | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const recordingRef = useRef<ReturnType<typeof useRadiologyRecording> | null>(null);
  const baselineTextRef = useRef("");
  const soundEnabledRef = useRef(true);
  const modeRef = useRef<"radiologia" | "geral">("radiologia");
  const liveTypingEnabledRef = useRef(false);
  // Last finalTextRaw already streamed into the focused window.
  // Reset to the baseline on every start() so only new finals are typed.
  const lastInjectedRef = useRef("");

  // Play beep sound (high pitch = start, low pitch = stop)
  const playBeep = useCallback((type: "start" | "stop") => {
    if (!soundEnabledRef.current) return;
    const audio = new Audio(beepUrl);
    audio.volume = type === "start" ? 0.3 : 0.2;
    audio.playbackRate = type === "start" ? 1.3 : 0.8;
    audio.play().catch(() => {});
  }, []);

  // Load saved settings on mount
  useEffect(() => {
    window.widgetBridge.hasApiKey().then((has) => {
      setNeedsSetup(!has);
    });
    window.widgetBridge.getSelectedAudioDeviceId().then((id) => {
      setAudioDeviceId(id || "");
    });
    window.widgetBridge.getSoundEnabled().then((enabled) => {
      setSoundEnabled(enabled);
      soundEnabledRef.current = enabled;
    });
    window.widgetBridge.getMode().then((m) => {
      setMode(m);
      modeRef.current = m;
    });
    window.widgetBridge.getWidgetOpacity().then((v) => {
      setWidgetOpacity(v);
    });
    window.widgetBridge.getLiveTyping().then((v) => {
      setLiveTypingEnabled(v);
      liveTypingEnabledRef.current = v;
    });
  }, []);

  // Apply opacity as CSS variable
  useEffect(() => {
    document.documentElement.style.setProperty("--widget-opacity", String(widgetOpacity));
  }, [widgetOpacity]);

  const handleSnapshot = useCallback((s: RadiologyTranscriptSnapshot) => {
    snapshotRef.current = s;
    setSnapshot(s);
  }, []);

  // Create custom MicrophoneSource when a specific device is selected
  const micSource = useMemo(() => {
    if (!audioDeviceId) return undefined;
    return new MicrophoneSource({
      constraints: {
        deviceId: { exact: audioDeviceId },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
        sampleRate: 16000
      }
    });
  }, [audioDeviceId]);

  const recording = useRadiologyRecording({
    onSnapshot: handleSnapshot,
    onError: (msg) => console.error("STT:", msg),
    source: micSource,
    mode
  });

  recordingRef.current = recording;

  const isRecording = recording.state === "recording";
  const isConnecting = startRequested && !isRecording;
  const bars = useAudioWaveform(isRecording, audioDeviceId || undefined);

  useEffect(() => {
    if (isRecording) {
      setStartRequested(false);
      setHasEverRecorded(true);
    }
  }, [isRecording]);

  const finalText = snapshot?.finalTextMedical ?? "";
  const partialText = snapshot?.partialTextMedical ?? "";
  const displayText = snapshot?.textMedical ?? "";
  const hasText = !!displayText;

  // Auto-resize
  useEffect(() => {
    if (containerRef.current) {
      window.widgetBridge.resize(containerRef.current.scrollHeight + 2);
    }
  }, [finalText, partialText, isRecording, isConnecting, needsSetup, showSettings]);

  // Live typing: when a new final chunk arrives, inject the delta into the
  // previously-focused window. Only active in "geral" mode (which already
  // returns punctuated text) while recording.
  const liveTypingActive = liveTypingEnabled && mode === "geral" && isRecording;
  const finalRaw = snapshot?.finalTextRaw ?? "";
  useEffect(() => {
    if (!liveTypingActive) return;
    const last = lastInjectedRef.current;
    if (!finalRaw.startsWith(last)) return;  // unexpected reset; skip this tick
    const delta = finalRaw.slice(last.length);
    if (!delta) return;
    lastInjectedRef.current = finalRaw;
    window.widgetBridge.injectIncremental(delta);
  }, [finalRaw, liveTypingActive]);

  // Manual toggle
  const handleToggleRec = useCallback(() => {
    setCopied(false);
    setShowSettings(false);
    const rec = recordingRef.current;
    if (!rec) return;
    if (rec.state === "recording" || rec.state === "paused") {
      setStartRequested(false);
      playBeep("stop");
      rec.stop();
    } else {
      baselineTextRef.current = snapshotRef.current?.finalTextRaw ?? "";
      lastInjectedRef.current = baselineTextRef.current;
      setSnapshot(null);
      setStartRequested(true);
      playBeep("start");
      rec.start();
    }
  }, [playBeep]);

  // Copy
  const handleCopy = useCallback(() => {
    const fullRaw = snapshotRef.current?.finalTextRaw ?? "";
    const baseline = baselineTextRef.current;
    const newRaw = fullRaw.startsWith(baseline) ? fullRaw.slice(baseline.length).trim() : fullRaw;
    const text = modeRef.current === "geral" ? newRaw : finalizeMedicalDictationPtBr(newRaw);
    if (text) {
      window.widgetBridge.copyText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }, []);

  // Clear text
  const handleClear = useCallback(() => {
    setSnapshot(null);
    snapshotRef.current = null;
    baselineTextRef.current = "";
    setCopied(false);
  }, []);

  // Sound toggle from settings
  const handleSoundToggle = useCallback((enabled: boolean) => {
    setSoundEnabled(enabled);
    soundEnabledRef.current = enabled;
    window.widgetBridge.setSoundEnabled(enabled);
  }, []);

  // Opacity change from settings
  const handleOpacityChange = useCallback((value: number) => {
    setWidgetOpacity(value);
    window.widgetBridge.setWidgetOpacity(value);
  }, []);

  // Live typing toggle from settings
  const handleLiveTypingToggle = useCallback((enabled: boolean) => {
    setLiveTypingEnabled(enabled);
    liveTypingEnabledRef.current = enabled;
    window.widgetBridge.setLiveTyping(enabled);
  }, []);

  // Mode change from settings
  const handleModeChange = useCallback((nextMode: "radiologia" | "geral") => {
    if (recordingRef.current?.state === "recording") {
      recordingRef.current.stop();
      setStartRequested(false);
    }
    setMode(nextMode);
    modeRef.current = nextMode;
    window.widgetBridge.setMode(nextMode);
  }, []);

  // Device change from settings
  const handleDeviceChange = useCallback((deviceId: string) => {
    // Stop recording if active before switching device
    if (recordingRef.current?.state === "recording") {
      recordingRef.current.stop();
      setStartRequested(false);
    }
    setAudioDeviceId(deviceId);
  }, []);

  // Save API key
  const handleSaveKey = useCallback(async () => {
    const key = apiKeyInput.trim();
    if (!key) {
      setSetupError("Cole a chave da API Soniox");
      return;
    }
    setSavingKey(true);
    setSetupError("");
    try {
      await window.widgetBridge.saveApiKey(key);
      setNeedsSetup(false);
    } catch {
      setSetupError("Erro ao salvar");
    }
    setSavingKey(false);
  }, [apiKeyInput]);

  const needsSetupRef = useRef(needsSetup);
  needsSetupRef.current = needsSetup;

  // IPC — register ONCE on mount, use refs to access latest state
  useEffect(() => {
    const bridge = window.widgetBridge;

    bridge.onStartRecording(() => {
      if (needsSetupRef.current) return;
      setCopied(false);
      baselineTextRef.current = snapshotRef.current?.finalTextRaw ?? "";
      lastInjectedRef.current = baselineTextRef.current;
      setSnapshot(null);
      setStartRequested(true);
      playBeep("start");
      recordingRef.current?.start();
    });

    bridge.onStopAndPaste(() => {
      setStartRequested(false);
      playBeep("stop");
      const rec = recordingRef.current;

      const finishLive = (snap: RadiologyTranscriptSnapshot | null) => {
        // In live-typing mode everything before the last tick was already
        // typed; flush only the trailing delta and hide the widget.
        const fullRaw = snap?.finalTextRaw ?? "";
        const last = lastInjectedRef.current;
        const delta = fullRaw.startsWith(last) ? fullRaw.slice(last.length) : fullRaw;
        if (delta) {
          lastInjectedRef.current = fullRaw;
          bridge.injectIncremental(delta);
        }
        bridge.hideWidget();
      };

      const finishBatch = (snap: RadiologyTranscriptSnapshot | null) => {
        const fullRaw = snap?.finalTextRaw ?? "";
        const baseline = baselineTextRef.current;
        const newRaw = fullRaw.startsWith(baseline)
          ? fullRaw.slice(baseline.length).trim()
          : fullRaw;
        const newMedical = modeRef.current === "geral" ? newRaw : finalizeMedicalDictationPtBr(newRaw);
        bridge.sendFinalText(newMedical);
      };

      const liveActive = liveTypingEnabledRef.current && modeRef.current === "geral";

      if (rec && (rec.state === "recording" || rec.state === "paused")) {
        rec.stop();
        // Wait for Soniox to finalize pending audio
        const waitForFinal = () => {
          const snap = snapshotRef.current;
          if (!snap?.partialTextRaw || snap.partialTextRaw.trim() === "") {
            if (liveActive) finishLive(snap);
            else finishBatch(snap);
          } else {
            setTimeout(waitForFinal, 100);
          }
        };
        setTimeout(waitForFinal, 200);
      } else {
        const snap = snapshotRef.current;
        if (liveActive) finishLive(snap);
        else finishBatch(snap);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Escape
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (showSettings) {
          setShowSettings(false);
          return;
        }
        setStartRequested(false);
        recordingRef.current?.stop();
        window.widgetBridge.hideWidget();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showSettings]);

  const dotClass = isRecording ? "active" : isConnecting ? "connecting" : "";
  const showWelcome = !isRecording && !isConnecting && !hasText && !hasEverRecorded && !needsSetup && !showSettings;

  // Loading state
  if (needsSetup === null) {
    return <div className="widget" ref={containerRef}><div className="widget-bar"><span className="status-label connecting-label">Carregando...</span></div></div>;
  }

  // Setup screen — no API key
  if (needsSetup) {
    return (
      <div className="widget" ref={containerRef}>
        <div className="setup">
          <div className="setup-title">RADFLOW - Configuracao</div>
          <div className="setup-desc">
            Cole abaixo a chave da API Soniox para ativar o reconhecimento de voz.
          </div>
          <input
            className="setup-input"
            type="password"
            placeholder="Cole a API Key aqui..."
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSaveKey()}
            autoFocus
          />
          {setupError && <div className="setup-error">{setupError}</div>}
          <button className="btn btn-save" onClick={handleSaveKey} disabled={savingKey}>
            {savingKey ? "Salvando..." : "Salvar e ativar"}
          </button>
          <div className="setup-hint">
            A chave fica salva localmente no seu computador.
            Obtenha em soniox.com
          </div>
          <div className="welcome-dev">Desenvolvido por LEO - Laudos Estruturados Online | L.e.o. Desenvolvimento de Softwares LTDA | CNPJ 34.133.345/0001-35</div>
        </div>
      </div>
    );
  }

  return (
    <div className="widget" ref={containerRef}>
      {/* Welcome — first launch */}
      {showWelcome && (
        <div className="welcome">
          <div className="welcome-title">RADFLOW</div>
          <div className="welcome-steps">
            <div className="welcome-step">
              <span className="step-key">Ctrl+Win</span>
              <span className="step-desc">Segure para gravar, solte para colar</span>
            </div>
            <div className="welcome-step">
              <span className="step-key">Gravar</span>
              <span className="step-desc">Ou clique no botao abaixo</span>
            </div>
            <div className="welcome-step">
              <span className="step-key">Copiar</span>
              <span className="step-desc">Botao copiar aparece com o texto</span>
            </div>
            <div className="welcome-step">
              <span className="step-key">Esc</span>
              <span className="step-desc">Cancela e esconde o widget</span>
            </div>
          </div>
          <div className="welcome-hint">Clique direito no icone da bandeja para configurar atalhos</div>
          <div className="welcome-dev">Desenvolvido por LEO - Laudos Estruturados Online | L.e.o. Desenvolvimento de Softwares LTDA | CNPJ 34.133.345/0001-35</div>
        </div>
      )}

      <div className="widget-bar">
        <img src={logoUrl} alt="" className="widget-logo" />

        <div className={`rec-dot ${dotClass}`}>
          {isRecording && <span className="rec-pulse" />}
          {isConnecting && <span className="rec-spin" />}
        </div>

        <div className="wave">
          {bars.map((a, i) => (
            <div key={i} className="wave-bar" style={{
              height: `${Math.max(3, a * 26)}px`,
              opacity: isRecording ? 0.5 + a * 0.5 : 0.12
            }} />
          ))}
        </div>

        {isConnecting && <span className="status-label connecting-label">Conectando...</span>}
        {isRecording && !hasText && <span className="status-label ready-label">Fale agora</span>}

        <button
          className={`btn ${isRecording ? "btn-stop" : isConnecting ? "btn-connecting" : "btn-rec"}`}
          onClick={handleToggleRec}
          disabled={isConnecting}
        >
          {isConnecting ? (
            "Conectando..."
          ) : isRecording ? (
            <>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" stroke="none">
                <rect x="6" y="6" width="12" height="12" rx="2" />
              </svg>
              Parar
            </>
          ) : (
            <>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0" />
              </svg>
              Gravar
            </>
          )}
        </button>

        {hasText && !isRecording && (
          <button className="btn btn-clear" onClick={handleClear} title="Limpar texto">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 6h18" />
              <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            </svg>
          </button>
        )}

        {hasText && (
          <button className="btn btn-copy" onClick={handleCopy} title="Copiar texto">
            {copied ? (
              <>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#4ade80" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                Copiado
              </>
            ) : (
              <>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="9" width="13" height="13" rx="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
                Copiar
              </>
            )}
          </button>
        )}

        {/* Gear — settings toggle */}
        <button className="btn btn-gear" onClick={() => setShowSettings(s => !s)} title="Configuracoes">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>

        <button className="btn btn-close" onClick={() => window.widgetBridge.closeApp()} title="Minimizar">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {/* Settings panel */}
      {showSettings && (
        <SettingsPanel
          selectedDeviceId={audioDeviceId}
          onDeviceChange={handleDeviceChange}
          soundEnabled={soundEnabled}
          onSoundToggle={handleSoundToggle}
          mode={mode}
          onModeChange={handleModeChange}
          widgetOpacity={widgetOpacity}
          onOpacityChange={handleOpacityChange}
          liveTypingEnabled={liveTypingEnabled}
          onLiveTypingToggle={handleLiveTypingToggle}
          onClose={() => setShowSettings(false)}
        />
      )}

      {hasText && (
        <div className="transcript">
          <span className="t-final">{finalText}</span>
          {partialText && <span className="t-partial"> {partialText}</span>}
        </div>
      )}
    </div>
  );
}
