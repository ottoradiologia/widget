import { useState, useEffect, useCallback } from "react";

type AudioDevice = {
  deviceId: string;
  label: string;
};

type HotkeyOption = {
  id: string;
  label: string;
  mode: string;
};

type SettingsPanelProps = {
  selectedDeviceId: string;
  onDeviceChange: (deviceId: string) => void;
  soundEnabled: boolean;
  onSoundToggle: (enabled: boolean) => void;
  onClose: () => void;
};

export function SettingsPanel({ selectedDeviceId, onDeviceChange, soundEnabled, onSoundToggle, onClose }: SettingsPanelProps) {
  const [devices, setDevices] = useState<AudioDevice[]>([]);
  const [hotkeyOptions, setHotkeyOptions] = useState<HotkeyOption[]>([]);
  const [activeHotkey, setActiveHotkey] = useState("");
  const [autoLaunch, setAutoLaunch] = useState(false);
  const [loading, setLoading] = useState(true);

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
    window.widgetBridge.setHotkey(id);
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
