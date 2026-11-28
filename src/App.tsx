import { useEffect, useRef, useState } from "react";
import { supabase, supabaseConfigured } from "./supabaseClient";

const MAX_LEN = 20000;
const AUDIO_PREFIX = "AUDIO:";

type Message = {
  id: number;
  name: string;
  content: string;
  created_at: string;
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

export default function App() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [name, setName] = useState(
    () => localStorage.getItem("chat-simples-nome") || ""
  );
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  async function load() {
    if (!supabase) return;
    const { data, error } = await supabase
      .from("messages")
      .select("id, name, content, created_at")
      .order("created_at", { ascending: true })
      .limit(500);
    if (error) {
      setError("Não consegui carregar as mensagens: " + error.message);
      return;
    }
    setMessages(data ?? []);
  }

  useEffect(() => {
    load();
    const client = supabase;
    if (!client) return;
    const channel = client
      .channel("messages-realtime")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          setMessages((prev) => [...prev, payload.new as Message]);
        }
      )
      .subscribe();
    // Reserva: atualiza a lista a cada 3 segundos mesmo sem realtime.
    const timer = setInterval(load, 3000);
    return () => {
      clearInterval(timer);
      client.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    const { error } = await supabase
      .from("messages")
      .insert({ name: trimmedName, content: trimmedText });
    setSending(false);
    if (error) {
      setError("Não consegui enviar a mensagem: " + error.message);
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
    const { error } = await supabase.from("messages").insert({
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

  return (
    <div className="page">
      <header className="header">
        <h1>Chat Simples</h1>
        <p>Qualquer um entra, escreve o nome e conversa. Sem login.</p>
      </header>

      {!supabaseConfigured && (
        <div className="notice">
          O banco ainda não foi configurado neste projeto. Rode o arquivo{" "}
          <code>supabase-setup.sql</code> no banco do Lovable Cloud e
          publique de novo.
        </div>
      )}

      <main className="chat">
        <div className="messages" ref={listRef}>
          {messages.length === 0 && (
            <p className="empty">
              Nenhuma mensagem ainda. Seja a primeira pessoa a escrever.
            </p>
          )}
          {messages.map((m) => (
            <div className="message" key={m.id}>
              <div className="meta">
                <strong>{m.name}</strong>
                <span>{formatTime(m.created_at)}</span>
              </div>
              {m.content.startsWith(AUDIO_PREFIX) ? (
                <audio
                  controls
                  preload="metadata"
                  src={m.content.slice(AUDIO_PREFIX.length)}
                />
              ) : (
                <p>{m.content}</p>
              )}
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
            <button onClick={send} disabled={sending || recording}>
              {sending ? "Enviando..." : "Enviar mensagem"}
            </button>
          </div>

          <div className="composer-row">
            {!recording ? (
              <button
                className="record-button"
                onClick={startRecording}
                disabled={sending}
              >
                Gravar áudio
              </button>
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
          {error && <p className="error">{error}</p>}
        </div>
      </main>

      <footer className="footer">
        Chat aberto — não coloque senhas aqui.
      </footer>
    </div>
  );
}
