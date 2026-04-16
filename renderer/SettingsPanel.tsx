import { useState, useEffect, useCallback } from "react";

type AudioDevice = {
  deviceId: string;
  label: string;
};

type HotkeyOption = {
  id: string;
  label: string;
  mode: string;
  warning?: string;
};

type HotkeyTestState =
  | { kind: "idle" }
  | { kind: "running" }
  | {
      kind: "done";
      result: {
        detected: boolean;
        hookActive: boolean;
        hotkeyId: string;
        latencyMs?: number;
        foregroundChanged?: boolean;
        reason?: "timeout" | "cancelled";
      };
    };

type SettingsPanelProps = {
  selectedDeviceId: string;
  onDeviceChange: (deviceId: string) => void;
  soundEnabled: boolean;
  onSoundToggle: (enabled: boolean) => void;
  mode: "radiologia" | "geral";
  onModeChange: (mode: "radiologia" | "geral") => void;
  widgetOpacity: number;
  onOpacityChange: (value: number) => void;
  liveTypingEnabled: boolean;
  onLiveTypingToggle: (enabled: boolean) => void;
  onClose: () => void;
};

type HotkeyTestResult = Extract<HotkeyTestState, { kind: "done" }>["result"];

function HotkeyTestReport({ result, onOpenLog }: { result: HotkeyTestResult; onOpenLog: () => void }) {
  // Caso 1: detectado e foco preservado — tudo certo
  if (result.detected && !result.foregroundChanged) {
    return (
      <div className="hotkey-test-report ok">
        OK — atalho detectado em {result.latencyMs}ms
      </div>
    );
  }

  // Caso 2: detectado, mas Windows roubou o foco
  if (result.detected && result.foregroundChanged) {
    return (
      <div className="hotkey-test-report warn">
        Atalho detectado, MAS o Windows mudou o foco — provavelmente outra acao
        do sistema esta consumindo essa combinacao.
        <div className="hotkey-test-hint-line">Tente F2, F3 ou F4 (sem conflito conhecido).</div>
      </div>
    );
  }

  // Caso 4: hook nao esta ativo
  if (!result.hookActive) {
    return (
      <div className="hotkey-test-report err">
        uiohook nao esta ativo — antivirus ou permissao bloqueando o componente nativo.
        <div className="hotkey-test-hint-line">
          <button className="btn-link" onClick={onOpenLog}>Abrir log</button>
        </div>
      </div>
    );
  }

  // Caso 3: hook ativo mas timeout
  return (
    <div className="hotkey-test-report err">
      Nada detectado em 8s — outro app deve estar capturando antes do RADFLOW
      (overlay de jogo, automacao tipo AutoHotKey, leitor de tela).
      <div className="hotkey-test-hint-line">
        Feche apps de overlay/automacao e teste de novo.{" "}
        <button className="btn-link" onClick={onOpenLog}>Abrir log</button>
      </div>
    </div>
  );
}

export function SettingsPanel({ selectedDeviceId, onDeviceChange, soundEnabled, onSoundToggle, mode, onModeChange, widgetOpacity, onOpacityChange, liveTypingEnabled, onLiveTypingToggle, onClose }: SettingsPanelProps) {
  const [devices, setDevices] = useState<AudioDevice[]>([]);
  const [hotkeyOptions, setHotkeyOptions] = useState<HotkeyOption[]>([]);
  const [activeHotkey, setActiveHotkey] = useState("");
  const [autoLaunch, setAutoLaunch] = useState(false);
  const [loading, setLoading] = useState(true);
  const [hotkeyTest, setHotkeyTest] = useState<HotkeyTestState>({ kind: "idle" });

  useEffect(() => {
    async function load() {
      // Force permission so labels are available
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach(t => t.stop());
      } catch { /* ignore */ }

      const allDevices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = allDevices
        .filter(d => d.kind === "audioinput")
        .map((d, i) => ({
          deviceId: d.deviceId,
          label: d.label || `Microfone ${i + 1}`
        }));
      setDevices(audioInputs);

      const [al, hkOpts, hkId] = await Promise.all([
        window.widgetBridge.getAutoLaunch(),
        window.widgetBridge.getHotkeyOptions(),
        window.widgetBridge.getHotkey()
      ]);
      setAutoLaunch(al);
      setHotkeyOptions(hkOpts);
      setActiveHotkey(hkId);
      setLoading(false);
    }
    load();
  }, []);

  const handleDeviceChange = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    const id = e.target.value;
    onDeviceChange(id);
    window.widgetBridge.saveSelectedAudioDeviceId(id);
  }, [onDeviceChange]);

  const handleHotkeyChange = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    const id = e.target.value;
    setActiveHotkey(id);
    setHotkeyTest({ kind: "idle" });
    window.widgetBridge.setHotkey(id);
  }, []);

  const handleTestHotkey = useCallback(async () => {
    setHotkeyTest({ kind: "running" });
    const result = await window.widgetBridge.runHotkeyTest();
    setHotkeyTest({ kind: "done", result });
  }, []);

  const handleOpenLog = useCallback(() => {
    window.widgetBridge.openLog();
  }, []);

  const handleAutoLaunch = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const enabled = e.target.checked;
    setAutoLaunch(enabled);
    window.widgetBridge.setAutoLaunch(enabled);
  }, []);

  if (loading) {
    return (
      <div className="settings-panel">
        <span className="settings-loading">Carregando...</span>
      </div>
    );
  }

  return (
    <div className="settings-panel">
      <div className="settings-header">
        <span className="settings-title">Configuracoes</span>
        <button className="btn btn-close-settings" onClick={onClose} title="Fechar configuracoes">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <div className="settings-row">
        <label className="settings-label">Modo de operacao</label>
        <select
          className="settings-select"
          value={mode}
          onChange={(e) => onModeChange(e.target.value as "radiologia" | "geral")}
        >
          <option value="radiologia">Radiologico</option>
          <option value="geral">Geral (pontuacao automatica)</option>
        </select>
      </div>

      <div className="settings-row">
        <label className="settings-label">Microfone</label>
        <select
          className="settings-select"
          value={selectedDeviceId}
          onChange={handleDeviceChange}
        >
          <option value="">Padrao do sistema</option>
          {devices.map(d => (
            <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
          ))}
        </select>
      </div>

      <div className="settings-row">
        <label className="settings-label">Tecla de atalho</label>
        <select
          className="settings-select"
          value={activeHotkey}
          onChange={handleHotkeyChange}
        >
          {hotkeyOptions.map(h => (
            <option key={h.id} value={h.id}>
              {h.label}{h.mode === "ptt" ? " (segurar)" : ""}
            </option>
          ))}
        </select>
        {(() => {
          const sel = hotkeyOptions.find(h => h.id === activeHotkey);
          return sel?.warning ? (
            <div className="hotkey-warning">{sel.warning}</div>
          ) : null;
        })()}
        <div className="hotkey-test-row">
          <button
            className="btn-test-hotkey"
            onClick={handleTestHotkey}
            disabled={hotkeyTest.kind === "running"}
          >
            {hotkeyTest.kind === "running" ? "Aguardando..." : "Testar atalho"}
          </button>
          {hotkeyTest.kind === "running" && (
            <span className="hotkey-test-hint">
              Pressione {hotkeyOptions.find(h => h.id === activeHotkey)?.label ?? "o atalho"} agora
            </span>
          )}
        </div>
        {hotkeyTest.kind === "done" && (
          <HotkeyTestReport result={hotkeyTest.result} onOpenLog={handleOpenLog} />
        )}
      </div>

      <div className="settings-row">
        <label className="settings-label">
          Opacidade do widget <span style={{ color: "#aaa", float: "right" }}>{Math.round(widgetOpacity * 100)}%</span>
        </label>
        <input
          type="range"
          min="0.3"
          max="1"
          step="0.05"
          value={widgetOpacity}
          onChange={(e) => onOpacityChange(parseFloat(e.target.value))}
          style={{ width: "100%" }}
        />
      </div>

      <div className="settings-row">
        <label className="settings-checkbox-label">
          <input
            type="checkbox"
            checked={soundEnabled}
            onChange={(e) => onSoundToggle(e.target.checked)}
          />
          Som ao iniciar/parar gravacao
        </label>
      </div>

      {mode === "geral" && (
        <div className="settings-row">
          <label className="settings-checkbox-label">
            <input
              type="checkbox"
              checked={liveTypingEnabled}
              onChange={(e) => onLiveTypingToggle(e.target.checked)}
            />
            Digitar ao vivo na janela ativa
          </label>
        </div>
      )}

      <div className="settings-row">
        <label className="settings-checkbox-label">
          <input
            type="checkbox"
            checked={autoLaunch}
            onChange={handleAutoLaunch}
          />
          Iniciar com o Windows
        </label>
      </div>
    </div>
  );
}
