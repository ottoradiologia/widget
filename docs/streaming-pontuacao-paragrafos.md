# Streaming de pontuação por parágrafos — guia de portabilidade

Este documento descreve como o widget RADFLOW recebe, processa e aplica na UI o
retorno do streaming de reconhecimento de voz com **pontuação automática**, e
serve de referência para portar essa lógica para outro projeto.

O repositório é apenas o **consumidor** do SDK Soniox (`@soniox/react`,
`@soniox/client`) e de um pacote interno `@soniox-lab/*` (alias Vite/TS para
`../soniox-react-lab/src/components/soniox/*`). Os internals da lib Soniox
(transporte WebSocket, parsing de chunks, modelo de pontuação) ficam fora do
escopo deste doc.

---

## 1. Visão geral do fluxo

```
                                                   ┌─────────────────────┐
                                                   │ main/api-server.ts  │
                                                   │ /api/soniox-api-key │
                                                   └──────────┬──────────┘
                                                              │ GET (renderer → localhost)
                                                              ▼
┌──────────────────────┐   apiKey()    ┌────────────────────────────────────┐
│ SonioxProvider       │ ◀──────────── │ fetchApiKey() em renderer/main.tsx │
│ (@soniox/react)      │               └────────────────────────────────────┘
└──────────┬───────────┘
           │ contexto React
           ▼
┌────────────────────────────────────────────────┐
│ useRadiologyRecording({ onSnapshot, onError,   │
│                         source, mode })        │   ← @soniox-lab/index
└──────────┬─────────────────────────────────────┘
           │ snapshot a cada chunk
           ▼
┌──────────────────────────────────────────────────────┐
│ handleSnapshot(s):                                   │
│   snapshotRef.current = s     (sync, fora do render) │
│   setSnapshot(s)              (dispara re-render)    │
└──────────┬───────────────────────────────────────────┘
           │
           ▼
┌──────────────────────────────────────────────────────┐
│ <span class="t-final">{finalText}</span>             │
│ <span class="t-partial"> {partialText}</span>        │
└──────────────────────────────────────────────────────┘

Stop / Paste:
  rec.stop()
  ─► aguarda partialTextRaw === "" (polling 100 ms)
  ─► newRaw = fullRaw.slice(baseline.length).trim()
  ─► mode "geral"      → newRaw  (já pontuado pela lib)
     mode "radiologia" → finalizeMedicalDictationPtBr(newRaw)
  ─► clipboard / IPC
```

---

## 2. Bootstrap: `SonioxProvider` e API key

Arquivo: `renderer/main.tsx:45-74`.

```tsx
let apiKeyPromise: Promise<string> | null = null;

async function fetchApiKey(): Promise<string> {
  if (!apiKeyPromise) {
    apiKeyPromise = (async () => {
      const port = await window.widgetBridge.getApiServerPort();
      const res  = await fetch(`http://localhost:${port}/api/soniox-api-key`);
      if (!res.ok) throw new Error("Falha ao obter chave Soniox.");
      const data = (await res.json()) as { api_key: string };
      return data.api_key;
    })().catch((err) => { apiKeyPromise = null; throw err; });
  }
  return apiKeyPromise;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <SonioxProvider apiKey={fetchApiKey}>
    <WidgetApp />
  </SonioxProvider>
);
```

Pontos importantes ao portar:

- `SonioxProvider` aceita `apiKey` como **função assíncrona**, não como string.
  A lib chama essa função quando precisa abrir a conexão (e pode rechamar em
  caso de expiração).
- Memoize a Promise (`apiKeyPromise`) para evitar refetch desnecessário; em
  caso de erro, zere a memo para permitir retry.
- **Nunca embuta a chave permanente no client.** O renderer pede a um endpoint
  local que conhece a chave.

### Backend mínimo

Arquivo: `main/api-server.ts:49-96`. Dois endpoints relevantes:

```ts
app.get("/api/soniox-api-key", (_req, res) => {
  const { sonioxApiKey } = getSonioxRuntimeConfig();
  res.json({ api_key: sonioxApiKey });
});

app.post("/api/temporary-key", async (req, res) => {
  const { sonioxApiKey, sonioxApiBase } = getSonioxRuntimeConfig();
  const expiresInSeconds =
    typeof req.body?.expiresInSeconds === "number" &&
    req.body.expiresInSeconds >= 30 &&
    req.body.expiresInSeconds <= 3600
      ? req.body.expiresInSeconds : 90;

  const response = await fetch(`${sonioxApiBase}/v1/auth/temporary-api-key`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${sonioxApiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      usage_type: "transcribe_websocket",
      expires_in_seconds: expiresInSeconds
    })
  });
  const payload = await response.json();
  res.json({ api_key: payload.api_key, expires_at: payload.expires_at });
});
```

O `usage_type: "transcribe_websocket"` confirma que o transporte do streaming é
**WebSocket** (gerenciado internamente por `@soniox/client`). Quando precisar
de mais isolamento, troque o renderer para pedir `/api/temporary-key` em vez da
chave permanente.

---

## 3. O hook `useRadiologyRecording`

Arquivo: `renderer/WidgetApp.tsx:86-93`.

```ts
const recording = useRadiologyRecording({
  onSnapshot: handleSnapshot,
  onError:    (msg) => console.error("STT:", msg),
  source:     micSource,           // MicrophoneSource | undefined
  mode                              // "radiologia" | "geral"
});

// recording.state: "idle" | "recording" | "paused" | ...
// recording.start()
// recording.stop()
```

### `source`: microfone customizado

`renderer/WidgetApp.tsx:72-84`. Quando o usuário escolhe um device específico:

```ts
const micSource = useMemo(() => {
  if (!audioDeviceId) return undefined;
  return new MicrophoneSource({
    constraints: {
      deviceId: { exact: audioDeviceId },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl:  false,
      channelCount: 1,
      sampleRate:   16000
    }
  });
}, [audioDeviceId]);
```

Para uso médico, todos os pós-processamentos do navegador são desligados — eles
distorcem a fala. `sampleRate: 16000` casa com o esperado pelo modelo de STT.

### `mode`: muda o pipeline de pontuação

- `"radiologia"` — o stream devolve texto **bruto** em `finalTextRaw`. A
  pontuação fica por conta de `finalizeMedicalDictationPtBr` (seção 8).
- `"geral"` — o stream já devolve texto **pontuado**; o app não pós-processa.

A troca em runtime para o stream antes de aplicar (`WidgetApp.tsx:172-180`):

```ts
const handleModeChange = useCallback((nextMode) => {
  if (recordingRef.current?.state === "recording") {
    recordingRef.current.stop();
    setStartRequested(false);
  }
  setMode(nextMode);
  modeRef.current = nextMode;
  window.widgetBridge.setMode(nextMode);
}, []);
```

---

## 4. Shape do snapshot

Inferido do uso em `renderer/WidgetApp.tsx`:

```ts
type RadiologyTranscriptSnapshot = {
  finalTextRaw:       string; // texto final acumulado, sem processamento
  partialTextRaw:     string; // hipótese parcial atual (muda a cada chunk)
  finalTextMedical:   string; // final já processado (pontuação/normalização)
  partialTextMedical: string; // parcial já processado
  textMedical:        string; // texto para exibição (final + partial mesclado)
};
```

Regras práticas (testadas no widget):

- `finalTextRaw` é **monotônico por prefixo**: novas frases sempre são
  acrescentadas no fim, nunca reescrevem o conteúdo anterior. Isso é o que
  permite o diff por baseline (seção 6).
- `partialTextRaw === ""` (ou `.trim() === ""`) significa que **a lib terminou
  de finalizar todo o áudio pendente**. É o sinal usado para detectar fim
  efetivo do stream após `stop()` (seção 7).

---

## 5. Snapshot → estado React → render incremental

`renderer/WidgetApp.tsx:66-69, 106-116, 458-463`.

```tsx
const handleSnapshot = useCallback((s: RadiologyTranscriptSnapshot) => {
  snapshotRef.current = s;   // acesso síncrono fora do render
  setSnapshot(s);             // dispara re-render
}, []);

const finalText   = snapshot?.finalTextMedical ?? "";
const partialText = snapshot?.partialTextMedical ?? "";
const displayText = snapshot?.textMedical ?? "";

return (
  <div className="transcript">
    <span className="t-final">{finalText}</span>
    {partialText && <span className="t-partial"> {partialText}</span>}
  </div>
);
```

A dupla escrita (ref + state) é deliberada:

- **Ref** é lida por callbacks IPC (`onStopAndPaste`, polling de finalização) e
  por `handleCopy`/`handleClear`, sem precisar entrar no ciclo de render.
- **State** dispara o re-render visual.

O auto-resize da janela Electron usa as mesmas dependências
(`WidgetApp.tsx:112-116`):

```ts
useEffect(() => {
  if (containerRef.current) {
    window.widgetBridge.resize(containerRef.current.scrollHeight + 2);
  }
}, [finalText, partialText, isRecording, isConnecting, needsSetup, showSettings]);
```

Alternativa com auto-scroll: `renderer/LiveTranscript.tsx:1-36` mostra o mesmo
padrão de dois `<span>`s isolado em um componente próprio.

---

## 6. Diff por baseline: extraindo só o trecho da última gravação

Como `finalTextRaw` acumula entre múltiplas sessões de gravação, o app salva um
"baseline" antes de iniciar e subtrai depois.

`renderer/WidgetApp.tsx:128-134, 220, 240-242, 255-257`:

```ts
// Antes de start():
baselineTextRef.current = snapshotRef.current?.finalTextRaw ?? "";
setSnapshot(null);
rec.start();

// Após stop() + finalização:
const fullRaw  = snap?.finalTextRaw ?? "";
const baseline = baselineTextRef.current;
const newRaw   = fullRaw.startsWith(baseline)
  ? fullRaw.slice(baseline.length).trim()
  : fullRaw;
```

Esse padrão **só funciona porque `finalTextRaw` é monotônico por prefixo**. Se
sua lib zerar/recomeçar o snapshot a cada `start()`, esse passo é
desnecessário.

---

## 7. Detectando fim de stream após `stop()`

`renderer/WidgetApp.tsx:227-261` (handler `onStopAndPaste`):

```ts
rec.stop();

const waitForFinal = () => {
  const snap = snapshotRef.current;
  if (!snap?.partialTextRaw || snap.partialTextRaw.trim() === "") {
    // pronto: fullRaw já contém todo o áudio finalizado
    const fullRaw = snap?.finalTextRaw ?? "";
    const baseline = baselineTextRef.current;
    const newRaw = fullRaw.startsWith(baseline)
      ? fullRaw.slice(baseline.length).trim()
      : fullRaw;
    const out = modeRef.current === "geral"
      ? newRaw
      : finalizeMedicalDictationPtBr(newRaw);
    bridge.sendFinalText(out);
  } else {
    setTimeout(waitForFinal, 100);    // polling de 100 ms
  }
};

setTimeout(waitForFinal, 200);         // espera inicial de 200 ms
```

Por que polling em vez de callback:

- `rec.stop()` retorna **antes** de a lib promover o último `partialTextRaw`
  para `finalTextRaw`.
- O hook não expõe um evento "onFinalized"; o app observa o próprio snapshot
  até `partialTextRaw` esvaziar.
- 200 ms inicial dá tempo para o primeiro snapshot pós-stop chegar; depois
  verifica a cada 100 ms.

Ao portar, se sua lib expuser uma promise/evento de finalização, prefira-os —
o polling aqui é um workaround pela ausência desse hook.

---

## 8. Finalização textual: `finalizeMedicalDictationPtBr`

Importação em `renderer/WidgetApp.tsx:4`:

```ts
import { finalizeMedicalDictationPtBr } from "@soniox-lab/punctuation";
```

Aplicada apenas no modo `"radiologia"` (linhas 142, 244, 258). É um
pós-processador de texto bruto para PT-BR de domínio médico (capitalização de
sentenças, pontuação, expansão de termos ditados).

A implementação vive no pacote externo `soniox-react-lab` (alias
`@soniox-lab/*`), **não está neste repo**. Ao portar:

- Se você só precisa de pontuação genérica, use `mode="geral"` e descarte esse
  passo — o stream já entrega texto pontuado.
- Se precisa do domínio médico em PT-BR, terá que reimplementar (ou copiar do
  pacote `soniox-react-lab` se tiver acesso).

---

## 9. Modo `"radiologia"` × `"geral"`

| Aspecto                  | `"radiologia"`                                | `"geral"`                          |
|--------------------------|-----------------------------------------------|------------------------------------|
| Pontuação no stream      | não (texto bruto)                             | sim (pontuação automática na lib)  |
| Pós-processamento client | `finalizeMedicalDictationPtBr(newRaw)`        | nenhum (`newRaw` direto)           |
| Vocabulário/modelo       | configurado dentro da lib via `mode`          | idem                               |
| Troca em runtime         | `stop()` antes de trocar (`WidgetApp.tsx:172-180`) | idem                          |

UI de seleção: `renderer/SettingsPanel.tsx` (label "Geral (pontuacao automatica)").

---

## 10. Cancelamento e tratamento de erro

- `onError` apenas loga (`WidgetApp.tsx:88`). Em produção, propague para o
  usuário (toast/banner) — falhas comuns: chave inválida, mic negado,
  conexão WebSocket caída.
- `Escape` (`WidgetApp.tsx:266-280`): para gravação e esconde widget.
- Troca de microfone (`WidgetApp.tsx:183-190`): força stop antes para evitar
  enviar áudio do device antigo.
- Não há `AbortController` explícito — o controle do stream está dentro do hook
  da lib (`recording.stop()`).

---

## 11. Roteiro para portar

1. Instalar `@soniox/client` e `@soniox/react`.
2. Envolver a árvore React com `<SonioxProvider apiKey={fetcherAssincrono}>`.
3. Expor um endpoint do seu backend que devolva a API key (ou uma chave
   temporária via `/v1/auth/temporary-api-key`). **Nunca embuta a chave
   permanente no client.**
4. Decidir entre:
   - Usar o hook `useRadiologyRecording` do pacote `soniox-react-lab` (se
     tiver acesso).
   - Reimplementar em cima de `@soniox/client` puro, replicando o snapshot
     `final/partial × raw/medical`.
5. Implementar `handleSnapshot` com **dupla escrita**: ref (síncrono) + setState
   (render).
6. Renderizar `finalText` e `partialText` em spans separados para distinguir
   visualmente texto confirmado de hipótese em vôo.
7. Se precisar extrair só o trecho da última gravação, implementar o **diff
   por baseline** (seção 6).
8. Para detectar fim do stream pós-`stop()`, implementar o **polling de
   `partialTextRaw` vazio** (seção 7) — ou usar o callback nativo se sua lib
   expuser um.
9. Para pontuação:
   - Caminho rápido: `mode="geral"` (lib pontua sozinha).
   - Caminho com domínio médico PT-BR: `mode="radiologia"` +
     `finalizeMedicalDictationPtBr` (precisa reimplementar / copiar do pacote
     externo).

### Atenção: dependência externa não presente neste repo

O hook `useRadiologyRecording` e a função `finalizeMedicalDictationPtBr` vivem
em `../soniox-react-lab/src/components/soniox/` (aliases em
`tsconfig.renderer.json:13-15` e `electron.vite.config.ts:37-44`). Se o outro
projeto não tiver acesso a esse pacote, será preciso consumir
`@soniox/client` diretamente e replicar:

- a construção das quatro variantes do snapshot (`final/partial × raw/medical`),
- a finalização de pontuação para o seu domínio.

---

## 12. Referências de código

- `renderer/main.tsx:45-74` — bootstrap, fetcher de API key, `SonioxProvider`.
- `renderer/WidgetApp.tsx:1-280` — ciclo de vida completo do stream.
  - `:66-69` — `handleSnapshot` (ref + setState).
  - `:72-84` — `MicrophoneSource` customizado.
  - `:86-93` — chamada do hook `useRadiologyRecording`.
  - `:106-116` — derivação de `finalText`/`partialText` e auto-resize.
  - `:128-134` — start com baseline.
  - `:138-148` — `handleCopy` com diff por baseline e finalização.
  - `:172-180` — `handleModeChange` (stop antes de trocar modo).
  - `:213-261` — IPC `onStartRecording`/`onStopAndPaste` com polling de
    finalização.
  - `:266-280` — Escape para cancelar.
  - `:458-463` — render dos dois spans (final + partial).
- `renderer/LiveTranscript.tsx:1-36` — variante isolada com auto-scroll.
- `main/api-server.ts:49-96` — endpoints `/api/soniox-api-key` e
  `/api/temporary-key`.
- `electron.vite.config.ts:37-44` e `tsconfig.renderer.json:13-15` — aliases
  para o pacote externo `@soniox-lab/*`.
