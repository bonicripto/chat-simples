import { useEffect, useRef, useState } from "react";
import { supabase, supabaseConfigured } from "./supabaseClient";

const MAX_LEN = 20000;
const AUDIO_PREFIX = "AUDIO:";
const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB

// Carregamento do chat (ordem do Vítor 05/12 ~10:44): o banco guarda TODAS
// as mensagens, mas o site abre cada grupo só com as últimas 30; o
// histórico completo só carrega quando o usuário pede no botão.
const HISTORY_LIMIT = 30;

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

type GroupMember = {
  id: number;
  group_id: number;
  name: string;
  role: string;
  status: string;
  created_at: string;
};

type GroupRequest = {
  id: number;
  group_id: number;
  name: string;
  status: string;
  created_at: string;
};

// Modelo de acesso (ordem do Vítor 30/11 ~15:45): o app NÃO tem login — a
// identidade é o nome digitado. O administrador é o Baldo, reconhecido pela
// função (role 'admin' em group_members), não por uma senha. Sem login, o
// controle é por nome: qualquer um pode digitar "Bidu" — ver o aviso no
// access-setup.sql e no README antes de tratar isto como segurança.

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

// Cor de cada pessoa nas conversas (ordem do Vítor, 04/12): o Bonellin é
// SEMPRE azul, o Baldo é SEMPRE verde; o resto varia por nome, sempre a
// mesma cor para o mesmo nome. Paleta sem azul nem verde para ninguém
// colidir com os dois. (Renomeado de Boni para Bonellin em 04/12 — o
// "boni" continua mapeado para as mensagens antigas ficarem azuis.)
function colorForName(name: string) {
  const n = name.trim().toLowerCase();
  if (n.startsWith("bonellin") || n.startsWith("boni")) return "#4da3ff";
  if (n.startsWith("baldo")) return "#34d399";
  const palette = [
    "#c084fc",
    "#fb923c",
    "#f472b6",
    "#2dd4bf",
    "#facc15",
    "#f87171",
    "#a3e635",
    "#22d3ee",
  ];
  let h = 0;
  for (let i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0;
  return palette[h % palette.length];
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

function roleLabel(role: string) {
  if (role === "owner") return "dono";
  if (role === "admin") return "administrador";
  return "membro";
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

// Texto de mensagem com corte em 10 linhas (ordem do Vítor 05/12 ~10:45):
// mostra "Ver mais" só quando o texto passa de 10 linhas; "Ver menos"
// recolhe. A medição usa o tamanho real renderizado (scrollHeight vs
// clientHeight), não contagem de caracteres. Componente em nível de
// módulo — nunca dentro do App, para não remontar a cada render.
function MessageText({
  id,
  content,
  expanded,
  onToggle,
}: {
  id: number;
  content: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const textRef = useRef<HTMLParagraphElement>(null);
  const [isLong, setIsLong] = useState(false);
  useEffect(() => {
    if (expanded) return;
    const el = textRef.current;
    if (el) setIsLong(el.scrollHeight > el.clientHeight + 2);
  }, [content, expanded]);
  return (
    <>
      <p
        ref={textRef}
        className={expanded ? "message-text" : "message-text clamped"}
      >
        {content}
      </p>
      {isLong && (
        <button className="see-more" onClick={onToggle}>
          {expanded ? "Ver menos" : "Ver mais"}
        </button>
      )}
    </>
  );
}

export default function App() {
  const [messages, setMessages] = useState<Message[]>([]);
  // Histórico completo já carregado neste grupo? O ref é a fonte da
  // verdade dentro de load() — o intervalo de 3 s capturou a closure da
  // 1ª renderização e não enxerga o state novo.
  const [historyFull, setHistoryFull] = useState(false);
  const historyFullRef = useRef(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  // Mensagens expandidas pelo "Ver mais" (por id).
  const [expandedMessages, setExpandedMessages] = useState<
    ReadonlySet<number>
  >(new Set());
  const [groups, setGroups] = useState<Group[]>([GERAL_FALLBACK]);
  const [activeGroup, setActiveGroup] = useState<Group | null>(null);
  const [groupsAvailable, setGroupsAvailable] = useState(true);
  // Modelo de acesso (ordem do Vítor 30/11 ~15:45): ninguém vê grupos nem
  // mensagens sem ser membro. accessAvailable=false significa que o
  // access-setup.sql ainda não rodou — aí o chat fica aberto como antes.
  const [accessAvailable, setAccessAvailable] = useState(false);
  // accessSetupMissing=true SÓ quando a consulta a group_members falha
  // dizendo que a tabela não existe (sinal real de que o SQL não rodou).
  // Antes era o !accessAvailable que acendia o aviso — mas ele também é
  // false antes de qualquer nome ser digitado, e o aviso aparecia à toa.
  const [accessSetupMissing, setAccessSetupMissing] = useState(false);
  // Nome só para entrar (login): a tela de entrada fica até o nome ser
  // enviado pelo botão "Entrar" — digitar não pode sumir com ela antes
  // da verificação, senão o chat abre em modo aberto e o campo de nome
  // aparece de novo no compositor. Depois de logado, o nome fica salvo
  // e nunca mais é pedido.
  const [nameSubmitted, setNameSubmitted] = useState(false);
  const [accessChecked, setAccessChecked] = useState(false);
  const [myGroups, setMyGroups] = useState<Group[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [pendingRequests, setPendingRequests] = useState<GroupRequest[]>([]);
  const [allMembers, setAllMembers] = useState<GroupMember[]>([]);
  // Grupo escolhido por tentativa na hora de liberar (painel do admin).
  const [approveGroupIds, setApproveGroupIds] = useState<
    Record<number, number>
  >({});
  const [adminBusy, setAdminBusy] = useState(false);
  // Painel de admin (ordem do Vítor 04/12 ~15:25): fechado por padrão, abre
  // como overlay — nunca empurra o chat para baixo. Centrado em membro (CRM),
  // não mais por grupo.
  const [adminOpen, setAdminOpen] = useState(false);
  const [expandedMember, setExpandedMember] = useState<string | null>(null);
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
  // Grudado no fim: abre direto na última mensagem e acompanha as novas.
  // Quando o usuário sobe para ler o histórico, solta — e só volta a
  // grudar quando ele desce até o fim. A ordem NÃO muda: a nova continua
  // embaixo, a antiga em cima (ordem do Vítor 04/12 ~23:42).
  const stickRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  // Tentativas de entrada já registradas nesta sessão (uma por nome).
  const attemptLoggedRef = useRef<Set<string>>(new Set());
  const timerRef = useRef<number | null>(null);
  // Espelhos em ref para os callbacks do realtime e do polling não ficarem
  // presos a valores antigos do estado.
  const groupsRef = useRef<Group[]>([GERAL_FALLBACK]);
  const activeGroupRef = useRef<Group | null>(null);
  const groupsAvailableRef = useRef(true);
  const accessAvailableRef = useRef(false);
  const myGroupsRef = useRef<Group[]>([]);
  const nameRef = useRef(name);

  useEffect(() => {
    nameRef.current = name;
  }, [name]);

  // Fecha o painel de admin com Escape.
  useEffect(() => {
    if (!adminOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAdminOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [adminOpen]);

  function setAccessAvailableBoth(value: boolean) {
    accessAvailableRef.current = value;
    setAccessAvailable(value);
  }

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
      setAccessChecked(true);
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
    const savedName = localStorage.getItem("chat-simples-nome") || "";
    if (savedName.trim()) {
      // Nome já salvo: verifica em quais grupos ele é membro.
      await checkAccess(savedName);
    } else {
      // Sem nome salvo: mostra a tela de entrada (só pede o nome, sem
      // listar grupos nem mensagens).
      setAccessChecked(true);
    }
  }

  // Modelo de acesso: verifica em quais grupos o nome digitado é membro e
  // ajusta a tela (chat com os grupos dele, ou só a tela de sem acesso).
  // Quando o access-setup.sql ainda não rodou (tabela group_members não
  // existe), o chat continua ABERTO como antes — nada quebra.
  async function checkAccess(typedName: string, silent = false) {
    if (!supabase) return;
    const trimmed = typedName.trim();
    if (!trimmed) {
      setAccessChecked(true);
      setMyGroups([]);
      myGroupsRef.current = [];
      return;
    }
    const { data: members, error } = await supabase
      .from("group_members")
      .select("group_id, role, status")
      .ilike("name", trimmed);
    if (error) {
      if (error.message.includes("group_members")) {
        // access-setup.sql ainda não aplicado: modo aberto.
        setAccessAvailableBoth(false);
        setAccessSetupMissing(true);
        setAccessChecked(true);
        setMyGroups(groupsRef.current);
        myGroupsRef.current = groupsRef.current;
        setIsAdmin(false);
        const saved = localStorage.getItem(ACTIVE_GROUP_KEY) || "geral";
        const active =
          groupsRef.current.find((g) => g.slug === saved) ??
          groupsRef.current[0];
        activeGroupRef.current = active;
        setActiveGroup(active);
        load();
        return;
      }
      if (!silent) setError("Não consegui verificar seu acesso: " + error.message);
      return;
    }
    setAccessAvailableBoth(true);
    setAccessSetupMissing(false);
    const active = ((members ?? []) as GroupMember[]).filter(
      (m) => m.status === "active"
    );
    const mine = groupsRef.current.filter((g) =>
      active.some((m) => m.group_id === g.id)
    );
    // Dono também administra: Vítor (owner) vê o painel como o Baldo (admin).
    const admin = active.some((m) => m.role === "admin" || m.role === "owner");
    setMyGroups(mine);
    myGroupsRef.current = mine;
    setIsAdmin(admin);
    setAccessChecked(true);
    if (mine.length === 0) {
      // Sem acesso a nenhum grupo: só a tela de sem acesso — e registra a
      // tentativa para o Baldo (ou o Vítor, ou o Bonellin) ver e liberar.
      void logAttempt(trimmed);
      setMessages([]);
      activeGroupRef.current = null;
      setActiveGroup(null);
      if (admin) void loadAdminData();
      return;
    }
    const saved = localStorage.getItem(ACTIVE_GROUP_KEY) || "geral";
    const nextActive = mine.find((g) => g.slug === saved) ?? mine[0];
    if (activeGroupRef.current?.id !== nextActive.id) {
      activeGroupRef.current = nextActive;
      setActiveGroup(nextActive);
      load();
    } else if (!silent) {
      load();
    }
    void refreshUnread();
    if (admin) void loadAdminData();
  }

  // Painel do administrador: tentativas de entrada + membros. Só dono/admin vê.
  async function loadAdminData() {
    if (!supabase) return;
    const { data: reqs } = await supabase
      .from("group_requests")
      .select("id, group_id, name, status, created_at")
      .eq("status", "pending")
      .order("created_at", { ascending: true });
    setPendingRequests(((reqs ?? []) as unknown as GroupRequest[]) ?? []);
    const { data: members } = await supabase
      .from("group_members")
      .select("id, group_id, name, role, status, created_at")
      .eq("status", "active")
      .order("created_at", { ascending: true });
    setAllMembers(((members ?? []) as unknown as GroupMember[]) ?? []);
  }

  // Tentativa de entrada SEM acesso (ordem do Vítor 04/12 ~23:26): NÃO
  // existe tela de solicitação — ninguém pede para entrar em grupo nenhum.
  // Quem tenta sem estar autorizado só vê que não tem acesso; o nome fica
  // registrado em group_requests para o Baldo (ou o Vítor, ou o Bonellin)
  // ver no painel e liberar no grupo que quiser. Registra uma vez por nome
  // por sessão; duplicata (23505) é ignorada em silêncio.
  async function logAttempt(attemptName: string) {
    if (!supabase) return;
    const key = attemptName.trim().toLowerCase();
    if (!key || attemptLoggedRef.current.has(key)) return;
    attemptLoggedRef.current.add(key);
    await supabase.from("group_requests").insert({
      group_id: 1, // Geral — só um marcador; o grupo liberado é escolhido no painel.
      name: attemptName.trim(),
      status: "pending",
    });
  }

  // Liberar entrada (ordem do Vítor 04/12 ~23:26): só Boni (Vítor), Baldo e
  // Bonellin — Beto e Goda não. O painel só aparece para dono/admin, e o
  // papel do nome é preservado (dono não vira membro comum).
  async function approveRequest(req: GroupRequest, groupId: number) {
    if (!supabase) return;
    setAdminBusy(true);
    const { error: memberError } = await supabase
      .from("group_members")
      .insert({
        group_id: groupId,
        name: req.name,
        role: roleForName(req.name),
        status: "active",
      });
    // 23505 = o nome já era membro (ex.: aprovar de novo) — segue mesmo assim.
    if (memberError && memberError.code !== "23505") {
      setAdminBusy(false);
      setError("Não consegui aprovar: " + memberError.message);
      return;
    }
    const { error } = await supabase
      .from("group_requests")
      .update({ status: "approved" })
      .eq("id", req.id);
    setAdminBusy(false);
    if (error) {
      setError(
        "Liberado no grupo, mas não consegui marcar a tentativa: " +
        error.message
      );
      return;
    }
    void loadAdminData();
  }

  async function rejectRequest(req: GroupRequest) {
    if (!supabase) return;
    setAdminBusy(true);
    const { error } = await supabase
      .from("group_requests")
      .update({ status: "rejected" })
      .eq("id", req.id);
    setAdminBusy(false);
    if (error) {
      setError("Não consegui rejeitar: " + error.message);
      return;
    }
    void loadAdminData();
  }

  async function removeMember(member: GroupMember) {
    if (!supabase) return;
    setAdminBusy(true);
    const { error } = await supabase
      .from("group_members")
      .delete()
      .eq("id", member.id);
    setAdminBusy(false);
    if (error) {
      setError("Não consegui remover: " + error.message);
      return;
    }
    void loadAdminData();
  }

  // Adiciona um nome a um grupo preservando o papel que ele já tem em outros
  // grupos (dono/administrador não viram membro comum). O insert por chave
  // anônima funciona: a política group_members_insert_all é aberta (ver o
  // seed) — é o mesmo caminho que o approveRequest já usa.
  function roleForName(memberName: string): string {
    const rows = allMembers.filter(
      (m) => m.name.toLowerCase() === memberName.toLowerCase()
    );
    if (rows.some((m) => m.role === "owner")) return "owner";
    if (rows.some((m) => m.role === "admin")) return "admin";
    return "member";
  }

  async function addMemberToGroup(memberName: string, groupId: number) {
    if (!supabase) return;
    setAdminBusy(true);
    const { error } = await supabase.from("group_members").insert({
      group_id: groupId,
      name: memberName,
      role: roleForName(memberName),
      status: "active",
    });
    setAdminBusy(false);
    if (error && error.code !== "23505") {
      setError("Não consegui adicionar: " + error.message);
      return;
    }
    void loadAdminData();
  }

  function enterWithName(entryName: string) {
    const trimmed = entryName.trim();
    if (!trimmed) {
      setError("Escreva seu nome para entrar.");
      return;
    }
    localStorage.setItem("chat-simples-nome", trimmed);
    setName(trimmed);
    setNameSubmitted(true);
    setError("");
    void checkAccess(trimmed);
  }

  function changeName() {
    localStorage.removeItem("chat-simples-nome");
    setName("");
    setNameSubmitted(false);
    setMyGroups([]);
    myGroupsRef.current = [];
    setIsAdmin(false);
    setPendingRequests([]);
    setAllMembers([]);
    setAdminOpen(false);
    setExpandedMember(null);
    setMessages([]);
    historyFullRef.current = false;
    setHistoryFull(false);
    setActiveGroup(null);
    activeGroupRef.current = null;
    setAccessChecked(true);
  }

  // Grupos que ESTE nome pode ver: só os que ele é membro (ou todos, no
  // modo aberto de antes do access-setup.sql).
  function visibleGroups(): Group[] {
    return accessAvailable ? myGroups : groups;
  }

  async function fetchMessages(
    columns: string,
    groupId: number | null,
    limit: number | null
  ): Promise<{
    data: Message[] | null;
    error: { message: string } | null;
  }> {
    let query = supabase!.from("messages").select(columns);
    if (limit != null) {
      // Últimas N: busca de trás pra frente e inverte na volta, para a
      // ordem na tela continuar a antiga em cima / nova embaixo.
      query = query.order("created_at", { ascending: false }).limit(limit);
    } else {
      query = query.order("created_at", { ascending: true });
    }
    if (groupId != null) query = query.eq("group_id", groupId);
    const res = await query;
    let data = (res.data ?? null) as unknown as Message[] | null;
    if (data && limit != null) data = [...data].reverse();
    return { data, error: res.error };
  }

  async function load() {
    if (!supabase) return;
    // Modelo de acesso: sem grupo ativo (tela de sem acesso), não carrega
    // mensagem nenhuma — nem em memória.
    if (accessAvailableRef.current && !activeGroupRef.current) return;
    const group = activeGroupRef.current;
    const groupId =
      groupsAvailableRef.current && group && group.id > 0 ? group.id : null;
    const limit = historyFullRef.current ? null : HISTORY_LIMIT;
    let res = await fetchMessages(FULL_COLUMNS, groupId, limit);
    if (res.error && res.error.message.includes("group_id")) {
      // Reserva: a coluna group_id não existe (groups-setup.sql ainda não
      // rodou) — carrega tudo como Geral, sem filtro.
      setGroupsAvailableBoth(false);
      res = await fetchMessages(FILE_COLUMNS, null, limit);
    }
    if (res.error && res.error.message.includes("file_")) {
      // Reserva: se o files-setup.sql ainda não rodou, as colunas de anexo
      // não existem — carrega só as colunas antigas para o chat não parar.
      const fallback = await fetchMessages(LEGACY_COLUMNS, null, limit);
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
    // Ordem do Vítor 05/12 ~10:44 (substitui a de 28/11, "sem limite"): o
    // site abre só com as últimas 30; o histórico completo só vem quando
    // o usuário pede no botão "Ver histórico completo". O banco continua
    // guardando todas as mensagens — nada é apagado.
    setMessages(
      (res.data ?? []).map((m) => ({
        ...m,
        group_id: (m as Message).group_id ?? null,
      }))
    );
  }

  // Botão "Ver histórico completo": carrega TODAS as mensagens do grupo
  // e volta para o topo da lista, para ler desde a primeira.
  async function loadFullHistory() {
    if (loadingHistory || historyFullRef.current) return;
    setLoadingHistory(true);
    historyFullRef.current = true;
    setHistoryFull(true);
    await load();
    setLoadingHistory(false);
    requestAnimationFrame(() => {
      const el = listRef.current;
      if (el) el.scrollTop = 0;
    });
  }

  // Conta as mensagens não lidas de cada grupo (desde a última visualização).
  async function refreshUnread() {
    if (!supabase || !groupsAvailableRef.current) return;
    const active = activeGroupRef.current;
    const next: Record<string, number> = {};
    // Badges só dos grupos que este nome pode ver.
    const list = accessAvailableRef.current
      ? myGroupsRef.current
      : groupsRef.current;
    for (const g of list) {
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
    // Não deixa abrir um grupo em que o nome não é membro (modo de acesso).
    if (accessAvailableRef.current) {
      if (!myGroupsRef.current.some((x) => x.id === g.id)) return;
    }
    if (activeGroupRef.current?.id === g.id) return;
    localStorage.setItem(ACTIVE_GROUP_KEY, g.slug);
    activeGroupRef.current = g;
    setActiveGroup(g);
    markSeen(g.slug);
    setUnread((prev) => ({ ...prev, [g.slug]: 0 }));
    historyFullRef.current = false;
    setHistoryFull(false);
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
    // A re-verificação silenciosa do acesso faz a liberação aparecer sozinha:
    // quem tentou e foi liberado entra no grupo sem recarregar a página.
    const timer = window.setInterval(() => {
      load();
      void refreshUnread();
      if (accessAvailableRef.current && nameRef.current.trim()) {
        void checkAccess(nameRef.current, true);
      }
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

  function scrollToBottom() {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }

  // Ao trocar de grupo, volta a abrir grudado na última mensagem.
  useEffect(() => {
    stickRef.current = true;
  }, [activeGroup]);

  useEffect(() => {
    if (!stickRef.current) return;
    // Espera o layout assentar (imagens/fontes) antes de descer.
    const raf = requestAnimationFrame(scrollToBottom);
    return () => cancelAnimationFrame(raf);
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
      // Sem nome não há como enviar — volta para a tela de entrada
      // (o nome só se pede lá, nunca no compositor).
      changeName();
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
      // Sem nome não há como enviar — volta para a tela de entrada.
      changeName();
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
    if (!name.trim()) {
      // Sem nome não há como enviar — volta para a tela de entrada.
      changeName();
      return;
    }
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

  function toggleExpand(id: number) {
    setExpandedMessages((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function renderMessage(m: Message) {
    if (m.file_url) {
      const isImage = m.file_type?.startsWith("image/") ?? false;
      return (
        <div className="file-attachment">
          {m.content !== m.file_name && (
            <MessageText
              id={m.id}
              content={m.content}
              expanded={expandedMessages.has(m.id)}
              onToggle={() => toggleExpand(m.id)}
            />
          )}
          {isImage && (
            <a href={m.file_url} target="_blank" rel="noopener noreferrer">
              <img
                className="file-preview"
                src={m.file_url}
                alt={m.file_name ?? "imagem anexada"}
                onLoad={() => {
                  if (stickRef.current) scrollToBottom();
                }}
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
    return (
      <MessageText
        id={m.id}
        content={m.content}
        expanded={expandedMessages.has(m.id)}
        onToggle={() => toggleExpand(m.id)}
      />
    );
  }

  function groupBadge(slug: string) {
    const count = unread[slug] ?? 0;
    if (count <= 0) return null;
    return <span className="group-badge">{count > 99 ? "99+" : count}</span>;
  }

  const showEntryScreen =
    supabaseConfigured && accessChecked && !nameSubmitted && !accessAvailable;
  const showBlockedScreen =
    supabaseConfigured &&
    accessChecked &&
    accessAvailable &&
    name.trim() !== "" &&
    myGroups.length === 0;
  // O chat só aparece depois do login (ou no modo aberto de antes do
  // access-setup.sql, quando accessSetupMissing=true). Antes, o chat
  // aparecia junto com a tela de entrada — grupos, mensagens e compositor
  // visíveis sem entrar — e parecia bugado: a caixa de nome sumia do nada
  // e o nome ficava pedindo de novo na hora de mandar a mensagem.
  const showChat =
    supabaseConfigured &&
    accessChecked &&
    (accessSetupMissing || (accessAvailable && myGroups.length > 0));

  // CRM de membros: um cartão por nome (deduplicado — o mesmo nome aparece
  // em vários grupos), com o papel mais alto que ele tem em qualquer grupo
  // (dono > administrador > membro).
  const memberCards: { name: string; role: string; rows: GroupMember[] }[] =
    (() => {
      const byName = new Map<
        string,
        { name: string; role: string; rows: GroupMember[] }
      >();
      for (const m of allMembers) {
        const key = m.name.toLowerCase();
        const existing = byName.get(key);
        if (existing) {
          existing.rows.push(m);
          if (
            m.role === "owner" ||
            (m.role === "admin" && existing.role !== "owner")
          ) {
            existing.role = m.role;
          }
        } else {
          byName.set(key, { name: m.name, role: m.role, rows: [m] });
        }
      }
      return [...byName.values()].sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR")
      );
    })();

  return (
    <div className="page">
      <header className="header">
        <h1>Chat Simples</h1>
        <p>
          {activeGroup ? activeGroup.name : "Geral"} ·{" "}
          {accessAvailable
            ? "Só membros entram — escreva seu nome para ver seus grupos."
            : accessSetupMissing
              ? "Qualquer um entra, escreve o nome e conversa. Sem login."
              : "Entre com seu nome para ver seus grupos."}
        </p>
        {((accessAvailable && name.trim() !== "") ||
          (isAdmin && accessAvailable)) && (
          <div className="header-row">
            {accessAvailable && name.trim() !== "" && (
              <button className="link-button" onClick={changeName}>
                Entrar com outro nome
              </button>
            )}
            {isAdmin && accessAvailable && (
              <button
                className="admin-button"
                onClick={() => {
                  void loadAdminData();
                  setAdminOpen(true);
                }}
              >
                Administração
                {pendingRequests.length > 0 && (
                  <span className="admin-count">
                    {pendingRequests.length}
                  </span>
                )}
              </button>
            )}
          </div>
        )}
      </header>

      {!supabaseConfigured && (
        <div className="notice">
          O banco ainda não foi configurado neste projeto. Rode o arquivo{" "}
          <code>supabase-setup.sql</code> no banco do projeto e
          publique de novo.
        </div>
      )}

      {supabaseConfigured && !groupsAvailable && (
        <div className="notice">
          Mostrando só o grupo Geral — para ativar os grupos, rode o arquivo{" "}
          <code>groups-setup.sql</code> no banco do projeto.
        </div>
      )}

      {supabaseConfigured && groupsAvailable && accessSetupMissing && accessChecked && (
        <div className="notice">
          O controle de acesso ainda não está ativo — rode o arquivo{" "}
          <code>access-setup.sql</code> no banco do projeto para
          ativar o controle de acesso.
        </div>
      )}

      {showEntryScreen && (
        <div className="access-card">
          <h2>Entrar no chat</h2>
          <p>
            Escreva seu nome para entrar nos grupos em que você já foi
            autorizado. Quem ainda não tem acesso não entra — o nome fica
            registrado para o Baldo liberar.
          </p>
          <div className="access-row">
            <input
              className="name-input"
              type="text"
              placeholder="Seu nome"
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") enterWithName(name);
              }}
            />
            <button onClick={() => enterWithName(name)}>Entrar</button>
          </div>
          {error && <p className="error">{error}</p>}
        </div>
      )}

      {showBlockedScreen && (
        <div className="access-card">
          <h2>Você ainda não tem acesso a nenhum grupo</h2>
          <p>
            Olá, <strong>{name.trim()}</strong>. Seu nome foi registrado —
            o Baldo (ou o Vítor, ou o Bonellin) vai liberar sua entrada.
            Enquanto isso, você não vê as mensagens nem os outros grupos.
          </p>
          <div className="access-row">
            <button onClick={() => void checkAccess(name.trim())}>
              Tentar de novo
            </button>
            <button className="link-button" onClick={changeName}>
              Entrar com outro nome
            </button>
          </div>
          {error && <p className="error">{error}</p>}
        </div>
      )}

      {isAdmin && accessAvailable && adminOpen && (
        <div className="admin-overlay" onClick={() => setAdminOpen(false)}>
          <aside
            className="admin-drawer"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Administração"
          >
            <div className="admin-drawer-header">
              <h2>Administração</h2>
              <button
                className="admin-close"
                onClick={() => setAdminOpen(false)}
                aria-label="Fechar"
              >
                ✕
              </button>
            </div>

            <h3>Tentaram entrar (sem acesso)</h3>
            <p className="access-note">
              Só Boni (Vítor), Baldo e Bonellin liberam entrada — Beto e
              Goda não.
            </p>
            {pendingRequests.length === 0 ? (
              <p className="access-note">Ninguém tentando entrar.</p>
            ) : (
              <ul className="admin-list">
                {pendingRequests.map((r) => (
                  <li key={r.id}>
                    <span>
                      <strong>{r.name}</strong> tentou entrar{" "}
                      <span className="muted">{formatTime(r.created_at)}</span>
                    </span>
                    <span className="admin-actions">
                      <select
                        className="group-select"
                        value={
                          approveGroupIds[r.id] ?? groups[0]?.id ?? ""
                        }
                        onChange={(e) =>
                          setApproveGroupIds((prev) => ({
                            ...prev,
                            [r.id]: Number(e.target.value),
                          }))
                        }
                      >
                        {groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={() =>
                          approveRequest(
                            r,
                            approveGroupIds[r.id] ?? groups[0]?.id ?? 1
                          )
                        }
                        disabled={adminBusy}
                      >
                        Liberar
                      </button>
                      <button
                        className="cancel-button"
                        onClick={() => rejectRequest(r)}
                        disabled={adminBusy}
                      >
                        Ignorar
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <h3>Membros</h3>
            {memberCards.length === 0 ? (
              <p className="access-note">Nenhum membro ainda.</p>
            ) : (
              <ul className="admin-list">
                {memberCards.map((card) => {
                  const key = card.name.toLowerCase();
                  const expanded = expandedMember === key;
                  const inIds = new Set(card.rows.map((r) => r.group_id));
                  const outGroups = groups.filter((g) => !inIds.has(g.id));
                  return (
                    <li key={key} className="admin-member-item">
                      <button
                        className="admin-member"
                        onClick={() =>
                          setExpandedMember(expanded ? null : key)
                        }
                      >
                        <span>
                          <strong>{card.name}</strong>{" "}
                          <span className={`role-badge role-${card.role}`}>
                            {roleLabel(card.role)}
                          </span>
                        </span>
                        <span className="muted">
                          {card.rows.length}{" "}
                          {card.rows.length === 1 ? "grupo" : "grupos"}{" "}
                          {expanded ? "▲" : "▼"}
                        </span>
                      </button>
                      {expanded && (
                        <div className="admin-member-detail">
                          <p className="admin-detail-label">Está em:</p>
                          <ul className="admin-list">
                            {card.rows.map((row) => (
                              <li key={row.id}>
                                <span>
                                  {groups.find((g) => g.id === row.group_id)
                                    ?.name ?? "grupo"}
                                </span>
                                {card.name.toLowerCase() !== "baldo" && (
                                  <button
                                    className="cancel-button mini-button"
                                    onClick={() => removeMember(row)}
                                    disabled={adminBusy}
                                  >
                                    Remover
                                  </button>
                                )}
                              </li>
                            ))}
                          </ul>
                          {outGroups.length > 0 && (
                            <>
                              <p className="admin-detail-label">
                                Adicionar a:
                              </p>
                              <ul className="admin-list">
                                {outGroups.map((g) => (
                                  <li key={g.id}>
                                    <span>{g.name}</span>
                                    <button
                                      className="mini-button"
                                      onClick={() =>
                                        addMemberToGroup(card.name, g.id)
                                      }
                                      disabled={adminBusy}
                                    >
                                      Adicionar
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {error && <p className="error">{error}</p>}
          </aside>
        </div>
      )}

      {!accessChecked && supabaseConfigured && (
        <p className="empty">Carregando...</p>
      )}

      {showChat && (
      <main className="chat-layout">
        <aside className="groups-sidebar">
          <h2>Grupos</h2>
          {visibleGroups().map((g) => (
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
            {visibleGroups().map((g) => (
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

          <div
            className="messages"
            ref={listRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              stickRef.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 120;
            }}
          >
            {messages.length === 0 && (
              <p className="empty">
                Nenhuma mensagem ainda neste grupo. Seja a primeira pessoa a
                escrever.
              </p>
            )}
            {!historyFull && messages.length >= HISTORY_LIMIT && (
              <button
                className="history-button"
                onClick={() => void loadFullHistory()}
                disabled={loadingHistory}
              >
                {loadingHistory
                  ? "Carregando histórico..."
                  : "Ver histórico completo"}
              </button>
            )}
            {messages.map((m) => {
              const color = colorForName(m.name);
              return (
                <div
                  className="message"
                  key={m.id}
                  style={{ borderLeft: `3px solid ${color}` }}
                >
                  <div className="meta">
                    <strong style={{ color }}>{m.name}</strong>
                    <span>{formatTime(m.created_at)}</span>
                  </div>
                  {renderMessage(m)}
                </div>
              );
            })}
          </div>

          <div className="composer">
            <textarea
              className="text-input"
              placeholder="Escreva sua mensagem..."
              maxLength={MAX_LEN}
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // Enter envia; Shift+Enter quebra a linha (ordem do Vítor
                // 04/12 ~23:41 — vale em todos os grupos, é o mesmo campo).
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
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
      )}

      <footer className="footer">
        {accessAvailable
          ? "Só membros entram — não coloque senhas aqui."
          : accessSetupMissing
            ? "Chat aberto — não coloque senhas aqui."
            : "Entre com seu nome para ver seus grupos."}
      </footer>
    </div>
  );
}
