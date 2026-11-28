import { useEffect, useRef, useState } from "react";
import { supabase, supabaseConfigured } from "./supabaseClient";

const MAX_LEN = 20000;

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

export default function App() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [name, setName] = useState(
    () => localStorage.getItem("chat-simples-nome") || ""
  );
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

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
              <p>{m.content}</p>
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
            <button onClick={send} disabled={sending}>
              {sending ? "Enviando..." : "Enviar mensagem"}
            </button>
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
