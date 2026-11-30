import { useEffect, useRef, useState } from "react";
import { supabase, supabaseConfigured } from "./supabaseClient";

const MAX_LEN = 20000;
const AUDIO_PREFIX = "AUDIO:";
const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB

// Extensões aceitas: imagens, PDF, documentos, áudio, vídeo e zip.
const FILE_ACCEPT =
  "image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.md,.rtf,.odt,.ods,.odp,audio/*,video/*,.zip,.rar,.7z";

const ALLOWED_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "heic", "heif", "avif",
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "md",
  "rtf", "odt", "ods", "odp",
  "mp3", "wav", "ogg", "opus", "m4a", "flac", "aac",
  "mp4", "mov", "mkv", "avi",
  "zip", "rar", "7z",
]);

const ACTIVE_GROUP_KEY = "chat-simples-grupo-ativo";
const seenKey = (slug: string) => `chat-simples-visto-${slug}`;

const FULL_COLUMNS =
  "id, name, content, created_at, file_url, file_name, file_size, file_type, group_id";
const FILE_COLUMNS =
  "id, name, content, created_at, file_url, file_name, file_size, file_type";
const LEGACY_COLUMNS = "id, name, content, created_at";

type Group = {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  created_at: string;
};

// Usado quando o groups-setup.sql ainda não foi aplicado: o chat inteiro
// vira um único grupo Geral, sem filtro.
const GERAL_FALLBACK: Group = {
  id: 0,
  slug: "geral",
  name: "Geral",
  description: "Conversa geral do chat.",
  created_at: "",
};

type Message = {
  id: number;
  name: string;
  content: string;
  created_at: string;
  file_url: string | null;
  file_name: string | null;
  file_size: number | null;
  file_type: string | null;
  group_id: number | null;
};

function formatTime(iso: string) {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatRecTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isAllowedFile(file: File) {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return ALLOWED_EXTENSIONS.has(ext);
}

// Baixa o arquivo de verdade: busca o conteúdo e força o download com o nome
// original. O atributo download sozinho é ignorado pelo navegador quando a URL
// é de outra origem (o Storage do Supabase), então o fetch garante o download.
// Se o fetch falhar, abre o arquivo numa nova aba como reserva.
async function downloadFile(url: string, fileName: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error("download falhou");
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  } catch {
    window.open(url, "_blank", "noopener");
  }
}

export default function App() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [groups, setGroups] = useState<Group[]>([GERAL_FALLBACK]);
  const [activeGroup, setActiveGroup] = useState<Group | null>(null);
  const [groupsAvailable, setGroupsAvailable] = useState(true);
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [name, setName] = useState(
    () => localStorage.getItem("chat-simples-nome") || ""
  );
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  // Espelhos em ref para os callbacks do realtime e do polling não ficarem
  // presos a valores antigos do estado.
  const groupsRef = useRef<Group[]>([GERAL_FALLBACK]);
  const activeGroupRef = useRef<Group | null>(null);
  const groupsAvailableRef = useRef(true);

  function setGroupsAvailableBoth(value: boolean) {
    groupsAvailableRef.current = value;
    setGroupsAvailable(value);
  }

  function markSeen(slug: string) {
    localStorage.setItem(seenKey(slug), new Date().toISOString());
  }

  async function loadGroups() {
    if (!supabase) return;
    const { data, error } = await supabase
      .from("groups")
      .select("id, slug, name, description, created_at")
      .order("created_at", { ascending: true });
    if (error || !data || data.length === 0) {
      // Reserva: se o groups-setup.sql ainda não rodou, a tabela de grupos
      // não existe — o chat inteiro vira o Geral, sem filtro, sem quebrar.
      setGroupsAvailableBoth(false);
      groupsRef.current = [GERAL_FALLBACK];
      activeGroupRef.current = GERAL_FALLBACK;
      setGroups([GERAL_FALLBACK]);
      setActiveGroup(GERAL_FALLBACK);
      load();
      return;
    }
    setGroupsAvailableBoth(true);
    groupsRef.current = data;
    setGroups(data);
    // Grupos nunca visitados começam como "vistos agora": o badge só conta
    // o que chegar depois da primeira visita.
    for (const g of data) {
      if (!localStorage.getItem(seenKey(g.slug))) markSeen(g.slug);
    }
    const saved = localStorage.getItem(ACTIVE_GROUP_KEY) || "geral";
    const active = data.find((g) => g.slug === saved) ?? data[0];
    activeGroupRef.current = active;
    setActiveGroup(active);
    load();
    void refreshUnread();
  }

  async function fetchMessages(
    columns: string,
    groupId: number | null
  ): Promise<{
    data: Message[] | null;
    error: { message: string } | null;
  }> {
    let query = supabase!
      .from("messages")
      .select(columns)
      .order("created_at", { ascending: true });
    if (groupId != null) query = query.eq("group_id", groupId);
    const res = await query;
    return {
      data: (res.data ?? null) as unknown as Message[] | null,
      error: res.error,
    };
  }

  async function load() {
    if (!supabase) return;
    const group = activeGroupRef.current;
    const groupId =
      groupsAvailableRef.current && group && group.id > 0 ? group.id : null;
    let res = await fetchMessages(FULL_COLUMNS, groupId);
    if (res.error && res.error.message.includes("group_id")) {
      // Reserva: a coluna group_id não existe (groups-setup.sql ainda não
      // rodou) — carrega tudo como Geral, sem filtro.
      setGroupsAvailableBoth(false);
      res = await fetchMessages(FILE_COLUMNS, null);
    }
    if (res.error && res.error.message.includes("file_")) {
      // Reserva: se o files-setup.sql ainda não rodou, as colunas de anexo
      // não existem — carrega só as colunas antigas para o chat não parar.
      const fallback = await fetchMessages(LEGACY_COLUMNS, null);
      if (!fallback.error) {
        setMessages(
          (fallback.data ?? []).map((m) => ({
            ...m,
            file_url: null,
            file_name: null,
            file_size: null,
            file_type: null,
            group_id: null,
          }))
        );
        return;
      }
    }
    if (res.error) {
      setError("Não consegui carregar as mensagens: " + res.error.message);
      return;
    }
    // Sem limite (ordem do Vítor 28/11 22:08): carrega TODAS as mensagens
    // do grupo. Antes tinha .limit(500) com asc — mostrava só as 500 mais
    // antigas e nada novo aparecia na tela depois de 500 msgs.
    setMessages(
      (res.data ?? []).map((m) => ({
        ...m,
        group_id: (m as Message).group_id ?? null,
      }))
    );
  }

  // Conta as mensagens não lidas de cada grupo (desde a última visualização).
  async function refreshUnread() {
    if (!supabase || !groupsAvailableRef.current) return;
    const active = activeGroupRef.current;
    const next: Record<string, number> = {};
    for (const g of groupsRef.current) {
      if (active && g.id === active.id) {
        next[g.slug] = 0;
        continue;
      }
      const seen = localStorage.getItem(seenKey(g.slug));
      let query = supabase
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("group_id", g.id);
      if (seen) query = query.gt("created_at", seen);
      const { count, error } = await query;
      if (!error) next[g.slug] = count ?? 0;
    }
    setUnread(next);
  }

  function switchGroup(g: Group) {
    if (activeGroupRef.current?.id === g.id) return;
    localStorage.setItem(ACTIVE_GROUP_KEY, g.slug);
    activeGroupRef.current = g;
    setActiveGroup(g);
    markSeen(g.slug);
    setUnread((prev) => ({ ...prev, [g.slug]: 0 }));
    load();
  }

  // Insere uma mensagem no grupo ativo. Se a coluna group_id ainda não
  // existir, tenta de novo sem ela para o envio não travar.
  async function insertMessage(row: {
    name: string;
    content: string;
    file_url?: string | null;
    file_name?: string | null;
    file_size?: number | null;
    file_type?: string | null;
  }): Promise<{ error: { message: string } | null }> {
    if (!supabase) return { error: { message: "sem banco configurado" } };
    const group = activeGroupRef.current;
    if (groupsAvailableRef.current && group && group.id > 0) {
      const res = await supabase
        .from("messages")
        .insert({ ...row, group_id: group.id });
      if (!res.error) return res;
      if (!res.error.message.includes("group_id")) return res;
      setGroupsAvailableBoth(false);
    }
    return supabase.from("messages").insert(row);
  }

  useEffect(() => {
    void loadGroups();
    // Reserva: atualiza a lista e os badges a cada 3 segundos mesmo sem realtime.
    const timer = window.setInterval(() => {
      load();
      void refreshUnread();
    }, 3000);
    return () => {
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Realtime do grupo ativo: ao trocar de grupo, troca a assinatura sem
  // recarregar a página.
  useEffect(() => {
    const client = supabase;
    if (!client || !activeGroup) return;
    const groupId =
      groupsAvailable && activeGroup.id > 0 ? activeGroup.id : null;
    const channel = client
      .channel(
        groupId != null ? `messages-realtime-${groupId}` : "messages-realtime"
      )
      .on(
        "postgres_changes",
        groupId != null
          ? {
              event: "INSERT",
              schema: "public",
              table: "messages",
              filter: `group_id=eq.${groupId}`,
            }
          : { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          const msg = payload.new as Message;
          setMessages((prev) => [...prev, msg]);
          // Quem está vendo o grupo já leu a mensagem que acabou de chegar.
          const active = activeGroupRef.current;
          if (active) localStorage.setItem(seenKey(active.slug), msg.created_at);
        }
      )
      .subscribe();
    return () => {
      client.removeChannel(channel);
    };
  }, [activeGroup, groupsAvailable]);

  // Realtime só para os badges: qualquer INSERT em outro grupo incrementa
  // o contador daquele grupo, mesmo sem abrir o grupo.
  useEffect(() => {
    const client = supabase;
    if (!client || !groupsAvailable || groups.length === 0) return;
    const channel = client
      .channel("messages-unread")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          const gid = (payload.new as Message).group_id;
          const active = activeGroupRef.current;
          if (gid == null || !active || gid === active.id) return;
          const g = groupsRef.current.find((x) => x.id === gid);
          if (!g) return;
          setUnread((prev) => ({ ...prev, [g.slug]: (prev[g.slug] ?? 0) + 1 }));
        }
      )
      .subscribe();
    return () => {
      client.removeChannel(channel);
    };
  }, [groupsAvailable, groups]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function send() {
    const trimmedName = name.trim();
    const trimmedText = text.trim();
    if (!trimmedName) {
      setError("Escreva seu nome antes de enviar.");
      return;
    }
    if (!trimmedText) {
      setError("Escreva uma mensagem antes de enviar.");
      return;
    }
    if (!supabase) {
      setError("Chat sem banco configurado. Fale com o administrador.");
      return;
    }
    setSending(true);
    setError("");
    const { error } = await insertMessage({
      name: trimmedName,
      content: trimmedText,
    });
    setSending(false);
    if (error) {
      setError("Não consegui enviar a mensagem: " + error.message);
      return;
    }
    localStorage.setItem("chat-simples-nome", trimmedName);
    setText("");
    load();
  }

  async function sendFile(file: File) {
    if (!name.trim()) {
      setError("Escreva seu nome antes de enviar o arquivo.");
      return;
    }
    if (!supabase) {
      setError("Chat sem banco configurado. Fale com o administrador.");
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setError(
        `O arquivo "${file.name}" tem ${formatFileSize(file.size)} e passa do limite de 25 MB por arquivo.`
      );
      return;
    }
    if (!isAllowedFile(file)) {
      setError(
        `O tipo do arquivo "${file.name}" não é aceito. Envie imagem, PDF, documento, áudio, vídeo ou zip.`
      );
      return;
    }
    setUploading(true);
    setError("");
    const safeName = file.name.replace(/[^\w.()\- ]+/g, "_");
    const storageName = `${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}-${safeName}`;
    const { error: uploadError } = await supabase.storage
      .from("chat-files")
      .upload(storageName, file, {
        contentType: file.type || undefined,
      });
    if (uploadError) {
      setUploading(false);
      setError(
        "Não consegui enviar o arquivo: " +
          uploadError.message +
          " (o administrador precisa rodar o files-setup.sql no banco)."
      );
      return;
    }
    const { data } = supabase.storage.from("chat-files").getPublicUrl(storageName);
    const trimmedName = name.trim();
    const trimmedText = text.trim();
    const { error } = await insertMessage({
      name: trimmedName,
      // Sem legenda, o nome do arquivo vira o conteúdo (a política da tabela
      // exige content com 1 a 20.000 caracteres).
      content: trimmedText || file.name,
      file_url: data.publicUrl,
      file_name: file.name,
      file_size: file.size,
      file_type: file.type || null,
    });
    setUploading(false);
    if (error) {
      setError("Não consegui enviar o arquivo: " + error.message);
      return;
    }
    localStorage.setItem("chat-simples-nome", trimmedName);
    setText("");
    load();
  }

  async function startRecording() {
    if (!name.trim()) {
      setError("Escreva seu nome antes de gravar.");
      return;
    }
    if (!supabase) {
      setError("Chat sem banco configurado. Fale com o administrador.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Este navegador não permite gravar áudio aqui.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : undefined,
      });
      recorderRef.current = recorder;
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        void sendAudio();
      };
      recorder.start();
      setRecSeconds(0);
      setRecording(true);
      setError("");
      timerRef.current = window.setInterval(() => {
        setRecSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setError(
        "Não consegui acessar o microfone. Permita o acesso ao microfone e tente de novo."
      );
    }
  }

  function stopRecording(sendIt: boolean) {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecording(false);
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (!recorder) return;
    if (!sendIt) {
      chunksRef.current = [];
      recorder.onstop = null;
      recorder.stream.getTracks().forEach((t) => t.stop());
      return;
    }
    if (recorder.state !== "inactive") recorder.stop();
  }

  async function sendAudio() {
    const blob = new Blob(chunksRef.current, { type: "audio/webm" });
    chunksRef.current = [];
    if (blob.size === 0) {
      setError("A gravação saiu vazia. Tente de novo.");
      return;
    }
    if (!supabase) return;
    setSending(true);
    setError("");
    const fileName = `${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}.webm`;
    const { error: uploadError } = await supabase.storage
      .from("audios")
      .upload(fileName, blob, { contentType: "audio/webm" });
    if (uploadError) {
      setSending(false);
      setError(
        "Não consegui enviar o áudio: " +
          uploadError.message +
          " (o administrador precisa rodar o audio-setup.sql no banco)."
      );
      return;
    }
    const { data } = supabase.storage.from("audios").getPublicUrl(fileName);
    const trimmedName = name.trim();
    const { error } = await insertMessage({
      name: trimmedName,
      content: `${AUDIO_PREFIX}${data.publicUrl}`,
    });
    setSending(false);
    if (error) {
      setError("Não consegui enviar o áudio: " + error.message);
      return;
    }
    localStorage.setItem("chat-simples-nome", trimmedName);
    load();
  }

  function renderMessage(m: Message) {
    if (m.file_url) {
      const isImage = m.file_type?.startsWith("image/") ?? false;
      return (
        <div className="file-attachment">
          {m.content !== m.file_name && <p>{m.content}</p>}
          {isImage && (
            <a href={m.file_url} target="_blank" rel="noopener noreferrer">
              <img
                className="file-preview"
                src={m.file_url}
                alt={m.file_name ?? "imagem anexada"}
              />
            </a>
          )}
          <div className="file-info">
            <span className="file-name">{m.file_name ?? "arquivo"}</span>
            {m.file_size != null && (
              <span className="file-size">{formatFileSize(m.file_size)}</span>
            )}
            <a
              className="download-link"
              href={m.file_url}
              download={m.file_name ?? undefined}
              onClick={(e) => {
                e.preventDefault();
                void downloadFile(m.file_url!, m.file_name ?? "arquivo");
              }}
            >
              Baixar
            </a>
          </div>
        </div>
      );
    }
    if (m.content.startsWith(AUDIO_PREFIX)) {
      const audioUrl = m.content.slice(AUDIO_PREFIX.length);
      return (
        <div className="audio-message">
          <audio controls preload="metadata" src={audioUrl} />
          <a
            className="download-link"
            href={audioUrl}
            download={`audio-${m.id}.webm`}
            onClick={(e) => {
              e.preventDefault();
              void downloadFile(audioUrl, `audio-${m.id}.webm`);
            }}
          >
            Baixar áudio
          </a>
        </div>
      );
    }
    return <p>{m.content}</p>;
  }

  function groupBadge(slug: string) {
    const count = unread[slug] ?? 0;
    if (count <= 0) return null;
    return <span className="group-badge">{count > 99 ? "99+" : count}</span>;
  }

  return (
    <div className="page">
      <header className="header">
        <h1>Chat Simples</h1>
        <p>
          {activeGroup ? activeGroup.name : "Geral"} · Qualquer um entra,
          escreve o nome e conversa. Sem login.
        </p>
      </header>

      {!supabaseConfigured && (
        <div className="notice">
          O banco ainda não foi configurado neste projeto. Rode o arquivo{" "}
          <code>supabase-setup.sql</code> no banco do Lovable Cloud e
          publique de novo.
        </div>
      )}

      {supabaseConfigured && !groupsAvailable && (
        <div className="notice">
          Mostrando só o grupo Geral — para ativar os grupos, rode o arquivo{" "}
          <code>groups-setup.sql</code> no banco do Lovable Cloud.
        </div>
      )}

      <main className="chat-layout">
        <aside className="groups-sidebar">
          <h2>Grupos</h2>
          {groups.map((g) => (
            <button
              key={g.id}
              className={
                activeGroup?.id === g.id ? "group-item active" : "group-item"
              }
              onClick={() => switchGroup(g)}
              title={g.description ?? g.name}
            >
              <span className="group-name">{g.name}</span>
              {groupBadge(g.slug)}
            </button>
          ))}
        </aside>

        <div className="chat">
          <div className="groups-chips">
            {groups.map((g) => (
              <button
                key={g.id}
                className={
                  activeGroup?.id === g.id ? "group-chip active" : "group-chip"
                }
                onClick={() => switchGroup(g)}
              >
                <span className="group-name">{g.name}</span>
                {groupBadge(g.slug)}
              </button>
            ))}
          </div>

          <div className="messages" ref={listRef}>
            {messages.length === 0 && (
              <p className="empty">
                Nenhuma mensagem ainda neste grupo. Seja a primeira pessoa a
                escrever.
              </p>
            )}
            {messages.map((m) => (
              <div className="message" key={m.id}>
                <div className="meta">
                  <strong>{m.name}</strong>
                  <span>{formatTime(m.created_at)}</span>
                </div>
                {renderMessage(m)}
              </div>
            ))}
          </div>

          <div className="composer">
            <input
              className="name-input"
              type="text"
              placeholder="Seu nome"
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <textarea
              className="text-input"
              placeholder="Escreva sua mensagem..."
              maxLength={MAX_LEN}
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send();
              }}
            />
            <div className="composer-row">
              <span className="counter">
                {text.length.toLocaleString("pt-BR")} /{" "}
                {MAX_LEN.toLocaleString("pt-BR")} caracteres
              </span>
              <button onClick={send} disabled={sending || recording || uploading}>
                {sending ? "Enviando..." : "Enviar mensagem"}
              </button>
            </div>

            <div className="composer-row">
              {!recording ? (
                <>
                  <button
                    className="record-button"
                    onClick={startRecording}
                    disabled={sending || uploading}
                  >
                    Gravar áudio
                  </button>
                  <button
                    className="attach-button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={sending || uploading}
                  >
                    {uploading ? "Enviando arquivo..." : "Anexar arquivo"}
                  </button>
                </>
              ) : (
                <>
                  <span className="recording-indicator">
                    Gravando... {formatRecTime(recSeconds)}
                  </span>
                  <button
                    className="stop-button"
                    onClick={() => stopRecording(true)}
                  >
                    Parar e enviar
                  </button>
                  <button
                    className="cancel-button"
                    onClick={() => stopRecording(false)}
                  >
                    Cancelar
                  </button>
                </>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept={FILE_ACCEPT}
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                // Limpa o valor para permitir escolher o mesmo arquivo de novo.
                e.target.value = "";
                if (f) void sendFile(f);
              }}
            />
            {error && <p className="error">{error}</p>}
          </div>
        </div>
      </main>

      <footer className="footer">
        Chat aberto — não coloque senhas aqui.
      </footer>
    </div>
  );
}
