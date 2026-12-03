"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabaseClient";
import { isAdminUser } from "@/lib/adminAuth";
import { extractStudyDataFromContentHtml } from "@/lib/articleSecurity";
import { validateStudyMetadata } from "@/lib/studyMetadataSchema";
import { restoreLatexFromRenderedHtml } from "@/lib/katexHelper";
import { stripGeneratedMindMapSvg } from "@/lib/mindmapHelper";
import { AI_SYSTEM_PROMPT_ARTIGOS, buildArticleAiPrompt } from "@/data/ai_prompt_instructions";
import { INITIAL_DEFAULT_DISCIPLINAS } from "@/data/categories";
import { 
  Plus, 
  BookOpen, 
  Trash2, 
  Eye, 
  EyeOff,
  CheckCircle2, 
  Sparkles, 
  BrainCircuit, 
  LayoutDashboard,
  FileText,
  Save,
  ArrowLeft,
  Lock,
  ShieldCheck,
  LogOut,
  User,
  Key,
  Pencil,
  XCircle,
  Upload,
  FolderTree,
  Tag,
  Layers,
  Calendar,
  Clock,
  FileEdit,
  History,
  RefreshCw,
  AlertCircle,
  BarChart3,
  TrendingUp,
  Users,
  Award,
  Activity,
  Flame,
  HelpCircle,
  Target,
  Search,
  StickyNote,
  X
} from "lucide-react";
import RichTextEditor from "@/components/admin/RichTextEditor";
import ArticleNotesModal from "@/components/admin/ArticleNotesModal";
import AdminAuthGate from "@/components/admin/AdminAuthGate";
import AdminCategoriesTab from "@/components/admin/AdminCategoriesTab";
import AdminStatsTab from "@/components/admin/AdminStatsTab";
import AdminAiPromptTab from "@/components/admin/AdminAiPromptTab";
import SemanticLintBanner from "@/components/admin/SemanticLintBanner";
import { uploadOptimizedArticleImage } from "@/lib/mediaStorage";

interface DbPost {
  id: string;
  title: string;
  slug: string;
  category_slug: string;
  subcategory?: string;
  banca?: string;
  summary: string;
  content_html?: string;
  read_time?: string;
  featured_image?: string;
  youtube_video_id?: string;
  tags?: any;
  status?: "published" | "draft" | "review" | "scheduled";
  scheduled_at?: string | null;
  study_data?: any;
  flashcards_count?: number;
  questions_count?: number;
  simulados_count?: number;
  infographics_count?: number;
  views_count?: number;
  published_at?: string;
  is_published?: boolean;
  admin_notes?: string;
  created_at?: string;
  updated_at?: string;
}

// Cache de sessão/memória para evitar refetches desnecessários ao sair e voltar para /admin
const ADMIN_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos
const ADMIN_POSTS_CACHE_KEY = "cf_admin_posts_cache_v1";
const ADMIN_SUBCATS_CACHE_KEY = "cf_admin_subcats_cache_v1";

// Colunas leves para a listagem e estatísticas (exclui `content_html` e `study_data`, reduzindo ~95% do tráfego)
const ADMIN_LIST_SELECT =
  "id, title, slug, category_slug, subcategory, banca, summary, read_time, featured_image, youtube_video_id, is_published, status, scheduled_at, tags, flashcards_count, questions_count, simulados_count, infographics_count, views_count, admin_notes, created_at, updated_at";
const ADMIN_LIST_FALLBACK_SELECT =
  "id, title, slug, category_slug, subcategory, banca, summary, read_time, featured_image, youtube_video_id, is_published, admin_notes, created_at, updated_at";

let memoryAdminPostsCache: { userId: string; data: DbPost[]; ts: number } | null = null;
let memoryAdminSubcatsCache: { data: string[]; ts: number } | null = null;

function readAdminPostsCache(userId: string): { data: DbPost[]; ts: number } | null {
  if (
    memoryAdminPostsCache &&
    memoryAdminPostsCache.userId === userId &&
    Date.now() - memoryAdminPostsCache.ts < ADMIN_CACHE_TTL_MS
  ) {
    return { data: memoryAdminPostsCache.data, ts: memoryAdminPostsCache.ts };
  }
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(ADMIN_POSTS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { userId: string; data: DbPost[]; ts: number };
    if (
      parsed &&
      parsed.userId === userId &&
      Array.isArray(parsed.data) &&
      Date.now() - parsed.ts < ADMIN_CACHE_TTL_MS
    ) {
      memoryAdminPostsCache = parsed;
      return { data: parsed.data, ts: parsed.ts };
    }
  } catch {}
  return null;
}

function writeAdminPostsCache(userId: string, data: DbPost[]): number {
  const ts = Date.now();
  // Mantém o espelho em sessionStorage enxuto (sem content_html / study_data pesados)
  const lightweight = data.map(({ content_html: _c, study_data: _s, ...rest }) => rest);
  memoryAdminPostsCache = { userId, data, ts };
  if (typeof window !== "undefined") {
    try {
      sessionStorage.setItem(ADMIN_POSTS_CACHE_KEY, JSON.stringify({ userId, data: lightweight, ts }));
    } catch {}
  }
  return ts;
}

function clearAdminCache(): void {
  memoryAdminPostsCache = null;
  memoryAdminSubcatsCache = null;
  if (typeof window !== "undefined") {
    try {
      sessionStorage.removeItem(ADMIN_POSTS_CACHE_KEY);
      sessionStorage.removeItem(ADMIN_SUBCATS_CACHE_KEY);
    } catch {}
  }
}

function mergeUniqueByKey<T>(existing: T[], incoming: T[], getKey: (item: T) => string): T[] {
  if (!incoming.length) return existing;
  const seen = new Set(existing.map((item) => getKey(item).trim().toLowerCase()).filter(Boolean));
  const merged = [...existing];
  for (const item of incoming) {
    const key = getKey(item).trim().toLowerCase();
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    merged.push(item);
  }
  return merged;
}

function slugifyArticleTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

function mergeTagsString(existingTagsStr: string, incomingTags: string[]): string {
  const existingList = (existingTagsStr || "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  return mergeUniqueByKey(existingList, incomingTags, (t) => t).join(", ");
}

interface ExtractedEmbeddedMetadata {
  hasAnyMetadata: boolean;
  title: string | null;
  slug: string | null;
  summary: string | null;
  subcategory: string | null;
  banca: string | null;
  tags: string[];
  status: "published" | "draft" | "review" | "scheduled" | null;
  scheduledAt: string | null;
  flashcards: any[];
  questions: any[];
  simulados: any[];
  infographics: any[];
  cleanedHtml: string;
}

function extractEmbeddedMetadataFromHtml(rawHtml: string): ExtractedEmbeddedMetadata {
  const empty: ExtractedEmbeddedMetadata = {
    hasAnyMetadata: false,
    title: null,
    slug: null,
    summary: null,
    subcategory: null,
    banca: null,
    tags: [],
    status: null,
    scheduledAt: null,
    flashcards: [],
    questions: [],
    simulados: [],
    infographics: [],
    cleanedHtml: rawHtml,
  };

  if (
    !rawHtml ||
    !/<!--\s*(?:TITLE|T[IÍ]TULO|SLUG|SUMMARY|RESUMO|SUBCATEGORY|SUBCATEGORIA|BANCA|TAGS|STATUS|SCHEDULED_AT|STUDY_DATA_JSON_B64|STUDY_DATA_JSON)\s*:/i.test(
      rawHtml
    )
  ) {
    return empty;
  }

  let cleanedHtml = rawHtml;
  let hasAnyMetadata = false;
  let title: string | null = null;
  let slug: string | null = null;
  let summary: string | null = null;
  let subcategory: string | null = null;
  let banca: string | null = null;
  let tags: string[] = [];
  let status: "published" | "draft" | "review" | "scheduled" | null = null;
  let scheduledAt: string | null = null;
  let flashcards: any[] = [];
  let questions: any[] = [];
  let simulados: any[] = [];
  let infographics: any[] = [];

  const titleMatch = rawHtml.match(/<!--\s*(?:TITLE|T[IÍ]TULO):\s*([\s\S]*?)\s*-->/i);
  if (titleMatch) {
    const rawTitle = (titleMatch[1] || "").replace(/\s+/g, " ").trim();
    if (rawTitle) {
      title = rawTitle;
      hasAnyMetadata = true;
    }
    cleanedHtml = cleanedHtml.replace(/<!--\s*(?:TITLE|T[IÍ]TULO):\s*[\s\S]*?\s*-->/gi, "");
  }

  const slugMatch = rawHtml.match(/<!--\s*SLUG:\s*([\s\S]*?)\s*-->/i);
  if (slugMatch) {
    const rawSlug = slugifyArticleTitle(slugMatch[1] || "");
    if (rawSlug) {
      slug = rawSlug;
      hasAnyMetadata = true;
    }
    cleanedHtml = cleanedHtml.replace(/<!--\s*SLUG:\s*[\s\S]*?\s*-->/gi, "");
  }

  const summaryMatch = rawHtml.match(/<!--\s*(?:SUMMARY|RESUMO):\s*([\s\S]*?)\s*-->/i);
  if (summaryMatch) {
    const rawSummary = (summaryMatch[1] || "").replace(/\s+/g, " ").trim();
    if (rawSummary) {
      summary = rawSummary;
      hasAnyMetadata = true;
    }
    cleanedHtml = cleanedHtml.replace(/<!--\s*(?:SUMMARY|RESUMO):\s*[\s\S]*?\s*-->/gi, "");
  }

  const subcategoryMatch = rawHtml.match(/<!--\s*(?:SUBCATEGORY|SUBCATEGORIA):\s*([\s\S]*?)\s*-->/i);
  if (subcategoryMatch) {
    const rawSub = (subcategoryMatch[1] || "").replace(/\s+/g, " ").trim();
    if (rawSub) {
      subcategory = rawSub;
      hasAnyMetadata = true;
    }
    cleanedHtml = cleanedHtml.replace(/<!--\s*(?:SUBCATEGORY|SUBCATEGORIA):\s*[\s\S]*?\s*-->/gi, "");
  }

  const bancaMatch = rawHtml.match(/<!--\s*BANCA:\s*([\s\S]*?)\s*-->/i);
  if (bancaMatch) {
    const rawBanca = (bancaMatch[1] || "").replace(/\s+/g, " ").trim();
    if (rawBanca) {
      banca = rawBanca;
      hasAnyMetadata = true;
    }
    cleanedHtml = cleanedHtml.replace(/<!--\s*BANCA:\s*[\s\S]*?\s*-->/gi, "");
  }

  const tagsMatch = rawHtml.match(/<!--\s*TAGS:\s*([\s\S]*?)\s*-->/i);
  if (tagsMatch) {
    const parsedTags = (tagsMatch[1] || "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    if (parsedTags.length > 0) {
      tags = parsedTags;
      hasAnyMetadata = true;
    }
    cleanedHtml = cleanedHtml.replace(/<!--\s*TAGS:\s*[\s\S]*?\s*-->/gi, "");
  }

  const statusMatch = rawHtml.match(/<!--\s*STATUS:\s*([\s\S]*?)\s*-->/i);
  if (statusMatch) {
    const rawStatus = (statusMatch[1] || "").trim().toLowerCase();
    if (
      rawStatus === "published" ||
      rawStatus === "draft" ||
      rawStatus === "review" ||
      rawStatus === "scheduled"
    ) {
      status = rawStatus;
      hasAnyMetadata = true;
    }
    cleanedHtml = cleanedHtml.replace(/<!--\s*STATUS:\s*[\s\S]*?\s*-->/gi, "");
  }

  const schedMatch = rawHtml.match(/<!--\s*SCHEDULED_AT:\s*([\s\S]*?)\s*-->/i);
  if (schedMatch) {
    const rawSched = (schedMatch[1] || "").trim();
    if (rawSched) {
      scheduledAt = rawSched;
      hasAnyMetadata = true;
    }
    cleanedHtml = cleanedHtml.replace(/<!--\s*SCHEDULED_AT:\s*[\s\S]*?\s*-->/gi, "");
  }

  const hasClosedStudyComment = /<!--\s*STUDY_DATA_JSON(?:_B64)?:\s*[\s\S]*?\s*-->/i.test(rawHtml);
  if (hasClosedStudyComment) {
    const rawStudyData = extractStudyDataFromContentHtml(rawHtml);
    if (rawStudyData && typeof rawStudyData === "object") {
      const validation = validateStudyMetadata(rawStudyData);
      const parsed = (validation.data || rawStudyData) as Record<string, unknown>;
      if (Array.isArray(parsed.flashcards)) flashcards = parsed.flashcards;
      if (Array.isArray(parsed.questions)) questions = parsed.questions;
      if (Array.isArray(parsed.simulados)) simulados = parsed.simulados;
      if (Array.isArray(parsed.infographics)) infographics = parsed.infographics;
      hasAnyMetadata = true;
      cleanedHtml = cleanedHtml
        .replace(/<!--\s*STUDY_DATA_JSON_B64:\s*[\s\S]*?\s*-->/gi, "")
        .replace(/<!--\s*STUDY_DATA_JSON:\s*[\s\S]*?\s*-->/gi, "");
    }
  }

  return {
    hasAnyMetadata,
    title,
    slug,
    summary,
    subcategory,
    banca,
    tags,
    status,
    scheduledAt,
    flashcards,
    questions,
    simulados,
    infographics,
    cleanedHtml: cleanedHtml.replace(/\n{3,}/g, "\n\n").trim(),
  };
}

export default function AdminPage() {
  const [posts, setPosts] = useState<DbPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"list" | "create" | "categories" | "stats" | "ai_prompt">("list");
  const [aiPromptTopic, setAiPromptTopic] = useState("");
  const [aiPromptBanca, setAiPromptBanca] = useState("");
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [newSubcategoryName, setNewSubcategoryName] = useState("");
  const [newSubcategoryCategory, setNewSubcategoryCategory] = useState("estude");
  const [customSubcategories, setCustomSubcategories] = useState<string[]>(INITIAL_DEFAULT_DISCIPLINAS);
  const [statusMessage, setStatusMessage] = useState("");
  const [autoSaveMessage, setAutoSaveMessage] = useState("");
  const [hasSavedDraft, setHasSavedDraft] = useState(false);

  // Rich Filter & Search State for Articles List
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<"all" | "published" | "draft" | "review" | "scheduled">("all");
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState("all");
  const [selectedBancaFilter, setSelectedBancaFilter] = useState("all");
  const [sortBy, setSortBy] = useState<"newest" | "oldest" | "title_asc">("newest");

  // Auth & Admin State
  const [userSession, setUserSession] = useState<any>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState("");
  const [isSubmittingLogin, setIsSubmittingLogin] = useState(false);

  const [studyToolTab, setStudyToolTab] = useState<"flashcards" | "questions" | "simulado" | "infographic">("flashcards");

  // Multi-item Study Tool Lists State
  const [flashcardsList, setFlashcardsList] = useState<any[]>([]);
  const [questionsList, setQuestionsList] = useState<any[]>([]);
  const [simuladosList, setSimuladosList] = useState<any[]>([]);
  const [infographicsList, setInfographicsList] = useState<any[]>([]);

  const [bulkFlashcardsText, setBulkFlashcardsText] = useState("");
  const [bulkQuestionsText, setBulkQuestionsText] = useState("");
  const [bulkSimuladosText, setBulkSimuladosText] = useState("");
  const [infographicCode, setInfographicCode] = useState("");

  // Item Editing States
  const [editingFlashcardIndex, setEditingFlashcardIndex] = useState<number | null>(null);
  const [editingQuestionIndex, setEditingQuestionIndex] = useState<number | null>(null);
  const [editingSimuladoIndex, setEditingSimuladoIndex] = useState<number | null>(null);
  const [editingInfographicIndex, setEditingInfographicIndex] = useState<number | null>(null);

  // Notes Modal State
  const [selectedNotesPost, setSelectedNotesPost] = useState<DbPost | null>(null);
  const [isNotesModalOpen, setIsNotesModalOpen] = useState(false);

  const initialFormDataState = {
    title: "",
    slug: "",
    category_slug: "estude",
    subcategory: "",
    banca: "",
    summary: "",
    content_html: "",
    read_time: "6 min de leitura",
    featured_image: "",
    youtube_video_id: "",
    tags: "",
    status: "published" as "published" | "draft" | "review" | "scheduled",
    scheduled_at: "",
    admin_notes: "",
    // Tool 1: Flashcards
    flashcardQuestion: "",
    flashcardAnswer: "",
    // Tool 2: Questões (Provas Pretéritas)
    questionType: "multipla_escolha_5",
    questionBanca: "",
    questionAno: "",
    questionOrgao: "",
    questionStatement: "",
    questionOptionA: "",
    questionOptionB: "",
    questionOptionC: "",
    questionOptionD: "",
    questionOptionE: "",
    questionCorrectOption: "0",
    questionExplanation: "",
    // Tool 3: Simulado (Questões Inéditas)
    simuladoType: "multipla_escolha_4",
    simuladoStatement: "",
    simuladoOptionA: "",
    simuladoOptionB: "",
    simuladoOptionC: "",
    simuladoOptionD: "",
    simuladoCorrectOption: "0",
    simuladoExplanation: "",
    // Tool 4: Infográfico
    infographicTitle: "",
    infographicSubtitle: "",
    infographicSummary: "",
    infographicUrl: "",
    infographicType: "resumo_visual" as "mapa_mental" | "resumo_visual" | "tabela_comparativa"
  };

  // Form State for creating a post (Pilar 4: Workflow Editorial & Status)
  const [formData, setFormData] = useState(initialFormDataState);

  const [isRefreshingPosts, setIsRefreshingPosts] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [loadingEditPostId, setLoadingEditPostId] = useState<string | null>(null);
  const loadedUserIdRef = useRef<string | null>(null);
  const isFetchingPostsRef = useRef<boolean>(false);

  const fetchPosts = async (options?: { force?: boolean; userId?: string }) => {
    const force = options?.force ?? false;
    const effectiveUserId = options?.userId || userSession?.user?.id || loadedUserIdRef.current || "";

    if (!force && effectiveUserId) {
      const cached = readAdminPostsCache(effectiveUserId);
      if (cached) {
        setPosts(cached.data);
        setLastSyncedAt(cached.ts);
        setLoading(false);
        return;
      }
    }

    if (isFetchingPostsRef.current) return;
    isFetchingPostsRef.current = true;

    // Só exibe tela "Carregando..." se ainda não houver artigos na tela
    if (posts.length === 0 && !memoryAdminPostsCache?.data?.length) {
      setLoading(true);
    } else {
      setIsRefreshingPosts(true);
    }

    try {
      let { data, error } = await supabase
        .from("posts")
        .select(ADMIN_LIST_SELECT)
        .order("created_at", { ascending: false });

      if (error && error.message?.toLowerCase().includes("column")) {
        const fallbackRes = await supabase
          .from("posts")
          .select(ADMIN_LIST_FALLBACK_SELECT)
          .order("created_at", { ascending: false });
        data = fallbackRes.data as any;
        error = fallbackRes.error;
      }

      if (error) {
        console.error("Erro ao buscar posts:", error.message || error);
      } else {
        const list = (data as unknown as DbPost[]) || [];
        setPosts(list);
        if (effectiveUserId) {
          const syncedTs = writeAdminPostsCache(effectiveUserId, list);
          setLastSyncedAt(syncedTs);
        } else {
          setLastSyncedAt(Date.now());
        }
      }
    } finally {
      isFetchingPostsRef.current = false;
      setLoading(false);
      setIsRefreshingPosts(false);
    }
  };

  const fetchSubcategories = async (force = false) => {
    if (!force && memoryAdminSubcatsCache && Date.now() - memoryAdminSubcatsCache.ts < ADMIN_CACHE_TTL_MS) {
      setCustomSubcategories((prev) =>
        Array.from(new Set([...INITIAL_DEFAULT_DISCIPLINAS, ...prev, ...memoryAdminSubcatsCache!.data]))
      );
      return;
    }

    if (!force && typeof window !== "undefined") {
      try {
        const raw = sessionStorage.getItem(ADMIN_SUBCATS_CACHE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as { data: string[]; ts: number };
          if (parsed && Array.isArray(parsed.data) && Date.now() - parsed.ts < ADMIN_CACHE_TTL_MS) {
            memoryAdminSubcatsCache = parsed;
            setCustomSubcategories((prev) =>
              Array.from(new Set([...INITIAL_DEFAULT_DISCIPLINAS, ...prev, ...parsed.data]))
            );
            return;
          }
        }
      } catch {}
    }

    try {
      const { data } = await supabase
        .from("subcategories")
        .select("name");

      if (data && data.length > 0) {
        const dbNames = data.map((item: any) => item.name).filter(Boolean);
        memoryAdminSubcatsCache = { data: dbNames, ts: Date.now() };
        if (typeof window !== "undefined") {
          try {
            sessionStorage.setItem(ADMIN_SUBCATS_CACHE_KEY, JSON.stringify(memoryAdminSubcatsCache));
          } catch {}
        }
        setCustomSubcategories((prev) => Array.from(new Set([...INITIAL_DEFAULT_DISCIPLINAS, ...prev, ...dbNames])));
      }
    } catch (err) {
      console.warn("Erro ao buscar subcategorias:", err);
    }
  };

  useEffect(() => {
    let subscription: any = null;

    // Remove qualquer sessão insegura legada salva em localStorage
    if (typeof window !== "undefined") {
      localStorage.removeItem("admin_session");
    }

    const hydrateAdminSession = (session: any, force = false) => {
      if (session && isAdminUser(session.user)) {
        const uid = session.user.id;
        setUserSession(session);
        // Evita refetch duplicado em INITIAL_SESSION, TOKEN_REFRESHED ou retorno de aba (visibilitychange)
        if (force || loadedUserIdRef.current !== uid) {
          loadedUserIdRef.current = uid;
          fetchPosts({ force, userId: uid });
          fetchSubcategories(force);
        }
      } else {
        loadedUserIdRef.current = null;
        setUserSession(null);
      }
      setIsCheckingAuth(false);
    };

    try {
      supabase.auth
        .getSession()
        .then(({ data }) => {
          hydrateAdminSession(data?.session || null, false);
        })
        .catch(() => setIsCheckingAuth(false));

      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        if (event === "SIGNED_OUT") {
          loadedUserIdRef.current = null;
          clearAdminCache();
          setUserSession(null);
          setIsCheckingAuth(false);
          return;
        }
        if (event === "TOKEN_REFRESHED") {
          // Apenas atualiza o access_token em memória, sem recarregar artigos do Supabase
          if (session && isAdminUser(session.user)) {
            setUserSession(session);
          }
          return;
        }
        hydrateAdminSession(session, false);
      });
      subscription = data?.subscription;
    } catch {
      setIsCheckingAuth(false);
    }

    return () => {
      if (subscription) subscription.unsubscribe();
    };
  }, []);

  // Ref estável para Auto-Save (não reinicia o intervalo de 30s a cada tecla digitada)
  const autoSaveStateRef = useRef({
    formData,
    editingPostId,
    flashcardsList,
    questionsList,
    simuladosList,
    infographicsList,
  });

  useEffect(() => {
    autoSaveStateRef.current = {
      formData,
      editingPostId,
      flashcardsList,
      questionsList,
      simuladosList,
      infographicsList,
    };
  }, [formData, editingPostId, flashcardsList, questionsList, simuladosList, infographicsList]);

  // Pilar 4: Salvamento Automático (Auto-Save) a cada 30 segundos no localStorage
  useEffect(() => {
    if (typeof window === "undefined") return;

    const savedLocalDraft = localStorage.getItem("blog_admin_autosave_draft");
    if (savedLocalDraft && !autoSaveStateRef.current.editingPostId) {
      setHasSavedDraft(true);
    }

    const interval = setInterval(() => {
      const current = autoSaveStateRef.current;
      // Não sobrescreve rascunho de novo artigo ao editar um artigo já existente
      if (current.editingPostId) return;

      if (current.formData.title.trim() || current.formData.content_html.trim()) {
        const timestamp = new Date().toLocaleTimeString("pt-BR");
        const autoSaveData = {
          ...current.formData,
          flashcardsList: current.flashcardsList,
          questionsList: current.questionsList,
          simuladosList: current.simuladosList,
          infographicsList: current.infographicsList,
          lastSavedAt: timestamp,
          savedAtIso: new Date().toISOString()
        };
        try {
          localStorage.setItem("blog_admin_autosave_draft", JSON.stringify(autoSaveData));
          setAutoSaveMessage(`Salvo automaticamente às ${timestamp}`);
        } catch {
          // Quota excedida no localStorage (ex: imagem muito grande)
        }
      }
    }, 30000); // 30 seconds

    return () => clearInterval(interval);
  }, []);

  const handleRestoreAutoSaveDraft = () => {
    try {
      const savedLocalDraft = localStorage.getItem("blog_admin_autosave_draft");
      if (savedLocalDraft) {
        const parsed = JSON.parse(savedLocalDraft);
        setFormData({
          ...initialFormDataState,
          title: parsed.title || "",
          slug: parsed.slug || "",
          category_slug: parsed.category_slug || "estude",
          subcategory: parsed.subcategory || "",
          banca: parsed.banca || "",
          summary: parsed.summary || "",
          content_html: parsed.content_html || "",
          read_time: parsed.read_time || "6 min de leitura",
          featured_image: parsed.featured_image || "",
          youtube_video_id: parsed.youtube_video_id || "",
          tags: parsed.tags || "",
          status: parsed.status || "draft",
          scheduled_at: parsed.scheduled_at || "",
          admin_notes: parsed.admin_notes || "",
          flashcardQuestion: parsed.flashcardQuestion || "",
          flashcardAnswer: parsed.flashcardAnswer || ""
        });
        if (Array.isArray(parsed.flashcardsList)) setFlashcardsList(parsed.flashcardsList);
        if (Array.isArray(parsed.questionsList)) setQuestionsList(parsed.questionsList);
        if (Array.isArray(parsed.simuladosList)) setSimuladosList(parsed.simuladosList);
        if (Array.isArray(parsed.infographicsList)) setInfographicsList(parsed.infographicsList);
        setHasSavedDraft(false);
        setStatusMessage("✅ Rascunho automático restaurado com sucesso!");
        setActiveTab("create");
      }
    } catch (e) {
      console.error("Erro ao restaurar rascunho:", e);
    }
  };

  const handleDiscardAutoSaveDraft = () => {
    localStorage.removeItem("blog_admin_autosave_draft");
    setHasSavedDraft(false);
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    setIsSubmittingLogin(true);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: adminEmail.trim(),
        password: adminPassword,
      });

      if (error || !data?.session) {
        setAuthError("❌ Credenciais incorretas ou serviço de autenticação indisponível.");
        setIsSubmittingLogin(false);
        return;
      }

      if (!isAdminUser(data.session.user)) {
        await supabase.auth.signOut();
        setUserSession(null);
        setAuthError(
          "❌ Acesso negado: esta conta não possui permissão de administrador (app_metadata.role = 'admin')."
        );
        setIsSubmittingLogin(false);
        return;
      }

      setUserSession(data.session);
      loadedUserIdRef.current = data.session.user.id;
      setAdminPassword("");
      setAuthError("");
      fetchPosts({ force: false, userId: data.session.user.id });
      fetchSubcategories(false);
    } catch {
      setAuthError("❌ Falha de comunicação com o Supabase Auth. Tente novamente.");
    }
    setIsSubmittingLogin(false);
  };

  const handleAdminLogout = async () => {
    try {
      await supabase.auth.signOut();
    } catch {}
    if (typeof window !== "undefined") {
      localStorage.removeItem("admin_session");
    }
    loadedUserIdRef.current = null;
    clearAdminCache();
    setAdminPassword("");
    setUserSession(null);
  };

  const handleFeaturedImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      alert("Por favor, selecione um arquivo de imagem válido (PNG, JPG, WEBP, GIF).");
      return;
    }

    setStatusMessage("⏳ Otimizando capa para WebP e enviando ao Supabase Storage...");
    try {
      const result = await uploadOptimizedArticleImage(file, "covers");
      setFormData((prev) => ({ ...prev, featured_image: result.url }));
      setStatusMessage(
        result.storageUploaded
          ? "✅ Capa otimizada (WebP) enviada para o Supabase Storage CDN!"
          : "✅ Capa otimizada (WebP Data URI) pronta para publicação."
      );
    } catch (err) {
      console.error("Erro ao processar imagem de capa:", err);
      setStatusMessage("⚠️ Erro ao processar a imagem de capa.");
    }
  };

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const title = e.target.value;
    // Ao editar um artigo já existente, preserva o slug atual para não quebrar URLs indexadas (SEO)
    if (editingPostId) {
      setFormData({ ...formData, title });
      return;
    }

    const generatedSlug = title
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s-]/g, "")
      .trim()
      .replace(/\s+/g, "-");

    setFormData({ ...formData, title, slug: generatedSlug });
  };

  const cleanArticleHtmlForStorage = (html: string): string => {
    if (!html) return "";
    return stripGeneratedMindMapSvg(restoreLatexFromRenderedHtml(html))
      .replace(/<!DOCTYPE[^>]*>/gi, "")
      .replace(/<\/?(html|head|body)[^>]*>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<meta[^>]*>/gi, "")
      .replace(/<title[\s\S]*?<\/title>/gi, "")
      .replace(/^\s*(?:<!--[\s\S]*?-->\s*)?<div[^>]*border-b[^>]*>\s*<h1[^>]*>[\s\S]*?<\/h1>\s*<\/div>/gi, "")
      .replace(/^\s*(?:<!--[\s\S]*?-->\s*)?<h1[^>]*>[\s\S]*?<\/h1>/gi, "")
      .replace(/<h2[^>]*>\s*<img[^>]*src="data:image[^"]*"[^>]*\/?>\s*/gi, '<h2 class="text-xl sm:text-2xl font-bold font-outfit text-slate-900 dark:text-white mt-8 mb-4">')

      .replace(/<!--\s*(?:TITLE|T[IÍ]TULO):\s*[\s\S]*?\s*-->/gi, "")
      .replace(/<!--\s*SLUG:\s*[\s\S]*?\s*-->/gi, "")
      .replace(/<!--\s*(?:SUMMARY|RESUMO):\s*[\s\S]*?\s*-->/gi, "")
      .replace(/<!--\s*(?:SUBCATEGORY|SUBCATEGORIA):\s*[\s\S]*?\s*-->/gi, "")
      .replace(/<!--\s*BANCA:\s*[\s\S]*?\s*-->/gi, "")
      .replace(/<!--\s*TAGS:\s*[\s\S]*?\s*-->/gi, "")
      .replace(/<!--\s*STATUS:\s*[\s\S]*?\s*-->/gi, "")
      .replace(/<!--\s*SCHEDULED_AT:\s*[\s\S]*?\s*-->/gi, "")
      .replace(/<!--\s*STUDY_DATA_JSON_B64:\s*[\s\S]*?\s*-->/gi, "")
      .replace(/<!--\s*STUDY_DATA_JSON:\s*[\s\S]*?\s*-->/gi, "")
      .replace(/,"points":\["Revisão rápida de pontos de alta incidência"\]\]\}?\s*-->/gi, "")
      .trim();
  };

  const handleEditorContentChange = (rawVal: string) => {
    const extracted = extractEmbeddedMetadataFromHtml(rawVal);

    if (!extracted.hasAnyMetadata) {
      setFormData((prev) => ({ ...prev, content_html: rawVal }));
      return;
    }

    setFormData((prev) => {
      const nextTitle = extracted.title ?? prev.title;
      const nextSlug = extracted.slug
        ? extracted.slug
        : extracted.title && (!editingPostId || !prev.slug.trim())
        ? slugifyArticleTitle(extracted.title)
        : prev.slug;

      return {
        ...prev,
        title: nextTitle,
        slug: nextSlug,
        summary: extracted.summary ?? prev.summary,
        subcategory: extracted.subcategory ?? prev.subcategory,
        banca: extracted.banca ?? prev.banca,
        content_html: extracted.cleanedHtml,
        tags: extracted.tags.length > 0 ? mergeTagsString(prev.tags, extracted.tags) : prev.tags,
        status: extracted.status ?? prev.status,
        scheduled_at: extracted.scheduledAt ?? prev.scheduled_at,
      };
    });

    if (extracted.flashcards.length > 0) {
      setFlashcardsList((prev) =>
        mergeUniqueByKey(prev, extracted.flashcards, (fc) => String(fc.question || ""))
      );
    }
    if (extracted.questions.length > 0) {
      setQuestionsList((prev) =>
        mergeUniqueByKey(prev, extracted.questions, (q) => String(q.statement || ""))
      );
    }
    if (extracted.simulados.length > 0) {
      setSimuladosList((prev) =>
        mergeUniqueByKey(prev, extracted.simulados, (s) => String(s.statement || ""))
      );
    }
    if (extracted.infographics.length > 0) {
      setInfographicsList((prev) =>
        mergeUniqueByKey(prev, extracted.infographics, (info) => String(info.title || ""))
      );
    }

    const summaryParts: string[] = [];
    if (extracted.title) summaryParts.push("título");
    if (extracted.slug) summaryParts.push("slug");
    if (extracted.summary) summaryParts.push("resumo");
    if (extracted.subcategory) summaryParts.push("subcategoria");
    if (extracted.banca) summaryParts.push("banca");
    if (extracted.tags.length > 0) summaryParts.push(`${extracted.tags.length} tag(s)`);
    if (extracted.flashcards.length > 0) summaryParts.push(`${extracted.flashcards.length} flashcard(s)`);
    if (extracted.questions.length > 0) summaryParts.push(`${extracted.questions.length} questão(ões)`);
    if (extracted.simulados.length > 0) summaryParts.push(`${extracted.simulados.length} simulado(s)`);
    if (extracted.infographics.length > 0) summaryParts.push(`${extracted.infographics.length} infográfico(s)`);
    if (extracted.status) summaryParts.push(`status "${extracted.status}"`);

    if (summaryParts.length > 0) {
      setStatusMessage(`✅ Importado automaticamente do HTML: ${summaryParts.join(", ")}!`);
    }
  };

  const handleStartEditPost = async (post: DbPost) => {
    let fullPost: DbPost = post;

    // Lazy-load sob demanda: busca `content_html` e `study_data` apenas do artigo clicado para edição
    if (typeof post.content_html !== "string") {
      setLoadingEditPostId(post.id);
      try {
        let { data, error } = await supabase
          .from("posts")
          .select("content_html, study_data")
          .eq("id", post.id)
          .single();

        if (error && error.message?.toLowerCase().includes("column")) {
          const fallbackRes = await supabase
            .from("posts")
            .select("content_html")
            .eq("id", post.id)
            .single();
          data = fallbackRes.data as any;
          error = fallbackRes.error;
        }

        if (error || !data) {
          setStatusMessage(`❌ Erro ao carregar conteúdo completo do artigo: ${error?.message || "não encontrado"}`);
          return;
        }

        fullPost = {
          ...post,
          content_html: data.content_html || "",
          study_data: (data as any).study_data ?? post.study_data,
        };

        // Mantém em memória para reabertura instantânea caso o admin volte a editar este artigo
        setPosts((prev) => prev.map((p) => (p.id === post.id ? fullPost : p)));
      } finally {
        setLoadingEditPostId(null);
      }
    }

    setEditingPostId(fullPost.id);
    // Reseta listas de ferramentas de estudo para evitar contaminação entre artigos
    setFlashcardsList([]);
    setQuestionsList([]);
    setSimuladosList([]);
    setInfographicsList([]);
    setEditingFlashcardIndex(null);
    setEditingQuestionIndex(null);
    setEditingSimuladoIndex(null);
    setEditingInfographicIndex(null);

    let tagsStr = Array.isArray(fullPost.tags) ? fullPost.tags.join(", ") : (fullPost.tags || "");
    let postStatus: "published" | "draft" | "review" | "scheduled" =
      fullPost.status || (fullPost.is_published ? "published" : "draft");
    let scheduledAtStr = fullPost.scheduled_at || "";

    const rawHtml = fullPost.content_html || "";
    if (rawHtml) {
      if (!tagsStr) {
        const match = rawHtml.match(/<!-- TAGS: ([\s\S]*?) -->/i);
        if (match && match[1]) {
          tagsStr = match[1].trim();
        }
      }
      if (!fullPost.status) {
        const statusMatch = rawHtml.match(/<!-- STATUS: ([\s\S]*?) -->/i);
        if (statusMatch && statusMatch[1]) {
          const s = statusMatch[1].trim();
          if (s === "published" || s === "draft" || s === "review" || s === "scheduled") {
            postStatus = s;
          }
        }
      }
      if (!scheduledAtStr) {
        const schedMatch = rawHtml.match(/<!-- SCHEDULED_AT: ([\s\S]*?) -->/i);
        if (schedMatch && schedMatch[1]) {
          scheduledAtStr = schedMatch[1].trim();
        }
      }
    }

    // Prefere coluna estruturada `study_data` (Fase 3) com fallback para comentários HTML
    const hasColumnStudyData =
      fullPost.study_data &&
      typeof fullPost.study_data === "object" &&
      Object.keys(fullPost.study_data).length > 0;
    const parsed = (
      hasColumnStudyData
        ? fullPost.study_data
        : extractStudyDataFromContentHtml(rawHtml)
    ) as any;

    if (parsed) {
      if (Array.isArray(parsed.flashcards)) setFlashcardsList(parsed.flashcards);
      if (Array.isArray(parsed.questions)) setQuestionsList(parsed.questions);
      if (Array.isArray(parsed.simulados)) setSimuladosList(parsed.simulados);
      if (Array.isArray(parsed.infographics)) setInfographicsList(parsed.infographics);
    }

    setFormData({
      ...initialFormDataState,
      title: fullPost.title || "",
      slug: fullPost.slug || "",
      category_slug: fullPost.category_slug || "estude",
      subcategory: fullPost.subcategory || "",
      banca: fullPost.banca || "",
      summary: fullPost.summary || "",
      content_html: cleanArticleHtmlForStorage(rawHtml),
      read_time: fullPost.read_time || "6 min de leitura",
      featured_image: fullPost.featured_image || "",
      youtube_video_id: fullPost.youtube_video_id || "",
      tags: tagsStr,
      status: postStatus,
      scheduled_at: scheduledAtStr,
      admin_notes: fullPost.admin_notes || ""
    });
    setActiveTab("create");
  };

  const handleOpenNotesModal = (post: DbPost) => {
    setSelectedNotesPost(post);
    setIsNotesModalOpen(true);
  };

  const handleSaveNotesFromModal = async (postId: string, notes: string) => {
    try {
      const { error } = await supabase
        .from("posts")
        .update({ admin_notes: notes })
        .eq("id", postId);

      if (error) {
        console.error("Erro ao salvar notas no Supabase:", error);
        alert("Erro ao salvar nota: " + error.message);
        return;
      }

      setPosts((prevPosts) => {
        const nextPosts = prevPosts.map((p) => (p.id === postId ? { ...p, admin_notes: notes } : p));
        const uid = userSession?.user?.id || loadedUserIdRef.current;
        if (uid) {
          const syncedTs = writeAdminPostsCache(uid, nextPosts);
          setLastSyncedAt(syncedTs);
        }
        return nextPosts;
      });

      if (selectedNotesPost && selectedNotesPost.id === postId) {
        setSelectedNotesPost((prev) => prev ? { ...prev, admin_notes: notes } : null);
      }
    } catch (e: any) {
      console.error("Erro ao salvar notas:", e);
    }
  };

  const handleCancelEdit = () => {
    setEditingPostId(null);
    setFormData(initialFormDataState);
    setFlashcardsList([]);
    setQuestionsList([]);
    setSimuladosList([]);
    setInfographicsList([]);
  };

  const handleAddSubcategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubcategoryName.trim()) return;

    const subName = newSubcategoryName.trim();

    try {
      // Persistir no Supabase na tabela subcategories
      const { error } = await supabase
        .from("subcategories")
        .insert([{ name: subName, category_slug: newSubcategoryCategory || "estude" }]);

      if (error && !error.message.toLowerCase().includes("unique") && !error.message.toLowerCase().includes("duplicate")) {
        console.warn("Aviso ao persistir subcategoria no Supabase:", error.message);
      }
    } catch (err) {
      console.warn("Erro ao salvar subcategoria no Supabase:", err);
    }

    if (!customSubcategories.includes(subName)) {
      setCustomSubcategories(prev => [...prev, subName]);
      setStatusMessage(`✅ Nova subcategoria "${subName}" criada e salva com sucesso no banco de dados!`);
    } else {
      setStatusMessage(`ℹ️ A subcategoria "${subName}" já existia no sistema.`);
    }

    setNewSubcategoryName("");
  };

  const handleDeleteSubcategory = async (subName: string) => {
    if (!confirm(`Tem certeza que deseja excluir a subcategoria "${subName}"?`)) return;
    try {
      await supabase.from("subcategories").delete().eq("name", subName);
      setCustomSubcategories(prev => prev.filter(s => s !== subName));
      setStatusMessage(`🗑️ Subcategoria "${subName}" removida com sucesso.`);
    } catch (err) {
      console.error("Erro ao excluir subcategoria:", err);
    }
  };

  // Helper Parser 1: Flashcards Bulk Import (Item 5)
  const handleParseBulkFlashcards = () => {
    if (!bulkFlashcardsText.trim()) return;
    const blocks = bulkFlashcardsText.split(/---|\n\n\n/).filter(b => b.trim());
    const newCards: any[] = [];

    blocks.forEach((block, idx) => {
      const lines = block.split("\n").map(l => l.trim()).filter(Boolean);
      let q = "";
      let a = "";

      lines.forEach(line => {
        if (/^(?:P|Pergunta|Q|Question):/i.test(line)) {
          q = line.replace(/^(?:P|Pergunta|Q|Question):/i, "").trim();
        } else if (/^(?:R|Resposta|A|Answer|Gabarito):/i.test(line)) {
          a = line.replace(/^(?:R|Resposta|A|Answer|Gabarito):/i, "").trim();
        } else if (!q) {
          q = line;
        } else if (!a) {
          a = line;
        }
      });

      if (q && a) {
        newCards.push({
          id: Date.now() + idx,
          question: q,
          answer: a,
          category: formData.subcategory || "Geral"
        });
      }
    });

    if (newCards.length > 0) {
      setFlashcardsList(prev => [...prev, ...newCards]);
      setBulkFlashcardsText("");
      setStatusMessage(`✅ ${newCards.length} Flashcards convertidos e adicionados!`);
    } else {
      setStatusMessage("⚠️ Estrutura não reconhecida. Use P: Pergunta \\n R: Resposta");
    }
  };

  // Flashcard Handlers (Add + Edit)
  const handleStartEditFlashcard = (index: number) => {
    const card = flashcardsList[index];
    if (!card) return;
    setFormData(prev => ({
      ...prev,
      flashcardQuestion: card.question || "",
      flashcardAnswer: card.answer || ""
    }));
    setEditingFlashcardIndex(index);
    setStudyToolTab("flashcards");
  };

  const handleCancelEditFlashcard = () => {
    setEditingFlashcardIndex(null);
    setFormData(prev => ({ ...prev, flashcardQuestion: "", flashcardAnswer: "" }));
  };

  const handleAddSingleFlashcard = () => {
    if (!formData.flashcardQuestion || !formData.flashcardAnswer) return;
    const targetId = editingFlashcardIndex !== null && flashcardsList[editingFlashcardIndex]?.id ? flashcardsList[editingFlashcardIndex].id : Date.now();
    const newCard = {
      id: targetId,
      question: formData.flashcardQuestion,
      answer: formData.flashcardAnswer,
      category: formData.subcategory || "Geral"
    };

    if (editingFlashcardIndex !== null) {
      setFlashcardsList(prev => prev.map((item, idx) => idx === editingFlashcardIndex ? newCard : item));
      setStatusMessage("✅ Flashcard atualizado com sucesso!");
      setEditingFlashcardIndex(null);
    } else {
      setFlashcardsList(prev => [...prev, newCard]);
      setStatusMessage("✅ Flashcard adicionado à lista do artigo!");
    }
    setFormData(prev => ({ ...prev, flashcardQuestion: "", flashcardAnswer: "" }));
  };

  // Question Handlers (Add + Edit)
  const handleStartEditQuestion = (index: number) => {
    const q = questionsList[index];
    if (!q) return;
    const isCE = q.type === "certo_errado";
    setFormData(prev => ({
      ...prev,
      questionBanca: q.banca || prev.banca || "",
      questionAno: q.ano ? String(q.ano) : "",
      questionOrgao: q.orgao || "",
      questionStatement: q.statement || "",
      questionType: isCE ? "certo_errado" : "multipla_escolha_5",
      questionOptionA: isCE ? "" : (q.options[0] || ""),
      questionOptionB: isCE ? "" : (q.options[1] || ""),
      questionOptionC: isCE ? "" : (q.options[2] || ""),
      questionOptionD: isCE ? "" : (q.options[3] || ""),
      questionOptionE: isCE ? "" : (q.options[4] || ""),
      questionCorrectOption: (q.correctIndex !== undefined ? q.correctIndex : 0).toString(),
      questionExplanation: q.explanation || ""
    }));
    setEditingQuestionIndex(index);
    setStudyToolTab("questions");
  };

  const handleCancelEditQuestion = () => {
    setEditingQuestionIndex(null);
    setFormData(prev => ({
      ...prev,
      questionBanca: "",
      questionAno: "",
      questionOrgao: "",
      questionStatement: "",
      questionOptionA: "",
      questionOptionB: "",
      questionOptionC: "",
      questionOptionD: "",
      questionOptionE: "",
      questionExplanation: ""
    }));
  };

  // Helper Parser 2: Questões (Provas Pretéritas) (Item 6 - Importação em Lote & Certo/Errado)
  const handleParseBulkQuestions = () => {
    if (!bulkQuestionsText.trim()) {
      setStatusMessage("⚠️ Cole o texto das questões de concurso para converter!");
      return;
    }
    const blocks = bulkQuestionsText.split(/---|\n\n\n|===/).filter(b => b.trim());
    const newQuestions: any[] = [];
    const missingErrors: string[] = [];

    blocks.forEach((blockText, idx) => {
      const blockNum = idx + 1;
      const bancaMatch = blockText.match(/(?:BANCA|Banca):\s*([^|\n]+)/i);
      const anoMatch = blockText.match(/(?:ANO|Ano):\s*([^|\n]+)/i);
      const orgaoMatch = blockText.match(/(?:ORGAO|ÓRGÃO|Orgao):\s*([^|\n]+)/i);
      const tipoMatch = blockText.match(/(?:TIPO|Tipo):\s*([^|\n]+)/i);

      const banca = bancaMatch ? bancaMatch[1].trim() : (formData.banca || "Cebraspe");
      const ano = anoMatch ? anoMatch[1].trim() : "2026";
      const orgao = orgaoMatch ? orgaoMatch[1].trim() : "Concurso Público";
      let qType = tipoMatch ? tipoMatch[1].trim() : "multipla_escolha_5";

      // Detect Certo ou Errado
      const isCertoErrado = /certo\s*ou\s*errado|certo\/errado|certo_errado/i.test(qType) || 
        (!blockText.match(/A\)\s*/i) && /gabarito:\s*(certo|errado|c|e)/i.test(blockText));

      let statement = "";
      const statementMatch = blockText.match(/(?:ENUNCIADO|STATEMENT|Questao|Questão):\s*([\s\S]*?)(?=[A-E]\)|GABARITO:|$)/i);
      if (statementMatch) {
        statement = statementMatch[1].trim();
      } else {
        statement = blockText.split("\nA)")[0].replace(/^(?:BANCA|TIPO|ANO|ORGAO):[^\n]*\n/gi, "").trim();
      }

      // Validação de Item Obrigatório 1: ENUNCIADO
      if (!statement) {
        missingErrors.push(`Bloco ${blockNum}: falta o ENUNCIADO`);
        return;
      }

      // Validação de Item Obrigatório 2: GABARITO
      const gabMatch = blockText.match(/(?:GABARITO|RESPOSTA):\s*(Certo|Errado|[A-E])\b/i);
      if (!gabMatch) {
        missingErrors.push(`Bloco ${blockNum}: falta o GABARITO (ex: GABARITO: A ou GABARITO: Certo)`);
        return;
      }

      let options: string[] = [];
      if (isCertoErrado) {
        qType = "certo_errado";
        options = ["Certo", "Errado"];
      } else {
        const optAMatch = blockText.match(/A\)\s*([^\n]+)/i);
        const optBMatch = blockText.match(/B\)\s*([^\n]+)/i);
        const optCMatch = blockText.match(/C\)\s*([^\n]+)/i);
        const optDMatch = blockText.match(/D\)\s*([^\n]+)/i);
        const optEMatch = blockText.match(/E\)\s*([^\n]+)/i);

        if (optAMatch) options.push(optAMatch[1].trim());
        if (optBMatch) options.push(optBMatch[1].trim());
        if (optCMatch) options.push(optCMatch[1].trim());
        if (optDMatch) options.push(optDMatch[1].trim());
        if (optEMatch) options.push(optEMatch[1].trim());

        // Validação de Item Obrigatório 3: 5 alternativas para Múltipla Escolha
        if (options.length < 5) {
          missingErrors.push(`Bloco ${blockNum}: múltipla escolha exige as 5 alternativas (A a E)`);
          return;
        }
      }

      let correctIndex = 0;
      const g = gabMatch[1].toUpperCase();
      if (isCertoErrado) {
        if (g === "CERTO" || g === "C" || g === "A" || g === "1") correctIndex = 0;
        else if (g === "ERRADO" || g === "E" || g === "B" || g === "2") correctIndex = 1;
      } else {
        if (g === "A" || g === "1") correctIndex = 0;
        else if (g === "B" || g === "2") correctIndex = 1;
        else if (g === "C" || g === "3") correctIndex = 2;
        else if (g === "D" || g === "4") correctIndex = 3;
        else if (g === "E" || g === "5") correctIndex = 4;
      }

      // Item OPCIONAL: GABARITO_COMENTADO / EXPLICACAO (Não impede a criação da questão)
      const expMatch = blockText.match(/(?:GABARITO_COMENTADO|COMENTARIO|EXPLICACAO):\s*([\s\S]*?)$/i);
      const explanation = expMatch ? expMatch[1].trim() : "";

      newQuestions.push({
        id: Date.now() + idx,
        banca,
        ano,
        orgao,
        type: qType,
        statement,
        options,
        correctIndex,
        explanation
      });
    });

    if (newQuestions.length > 0) {
      setQuestionsList(prev => [...prev, ...newQuestions]);
      setBulkQuestionsText("");
      const warnStr = missingErrors.length > 0 ? ` (⚠️ Blocos com campos obrigatórios ausentes: ${missingErrors.join("; ")})` : "";
      setStatusMessage(`✅ ${newQuestions.length} Questão(ões) de Concurso adicionada(s) com sucesso!${warnStr}`);
    } else {
      setStatusMessage(`⚠️ Nenhuma questão convertida. Erros encontrados: ${missingErrors.join("; ")}`);
    }
  };

  const handleAddSingleQuestion = () => {
    if (!formData.questionStatement.trim()) {
      setStatusMessage("⚠️ Campo OBRIGATÓRIO ausente: Preencha o Enunciado da questão!");
      return;
    }

    const isCertoErrado = formData.questionType === "certo_errado";
    let opts: string[] = [];

    if (isCertoErrado) {
      opts = ["Certo", "Errado"];
    } else {
      if (
        !formData.questionOptionA.trim() ||
        !formData.questionOptionB.trim() ||
        !formData.questionOptionC.trim() ||
        !formData.questionOptionD.trim() ||
        !formData.questionOptionE.trim()
      ) {
        setStatusMessage("⚠️ Campos OBRIGATÓRIOS ausentes: Preencha todas as 5 alternativas (A, B, C, D, E)!");
        return;
      }
      opts = [
        formData.questionOptionA.trim(),
        formData.questionOptionB.trim(),
        formData.questionOptionC.trim(),
        formData.questionOptionD.trim(),
        formData.questionOptionE.trim()
      ];
    }

    const existingQuestion = editingQuestionIndex !== null ? questionsList[editingQuestionIndex] : null;
    const targetId = existingQuestion?.id ? existingQuestion.id : Date.now();
    const newQuestion = {
      id: targetId,
      banca: formData.questionBanca.trim() || existingQuestion?.banca || formData.banca || "Cebraspe",
      ano: formData.questionAno.trim() || (existingQuestion?.ano ? String(existingQuestion.ano) : String(new Date().getFullYear())),
      orgao: formData.questionOrgao.trim() || existingQuestion?.orgao || "Concurso Público",
      type: isCertoErrado ? "certo_errado" : "multipla_escolha_5",
      statement: formData.questionStatement.trim(),
      options: opts,
      correctIndex: parseInt(formData.questionCorrectOption || "0", 10),
      explanation: formData.questionExplanation.trim()
    };

    if (editingQuestionIndex !== null) {
      setQuestionsList(prev => prev.map((item, idx) => idx === editingQuestionIndex ? newQuestion : item));
      setStatusMessage("✅ Questão atualizada com sucesso!");
      setEditingQuestionIndex(null);
    } else {
      setQuestionsList(prev => [...prev, newQuestion]);
      setStatusMessage("✅ Questão adicionada à lista!");
    }

    setFormData(prev => ({
      ...prev,
      questionBanca: "",
      questionAno: "",
      questionOrgao: "",
      questionStatement: "",
      questionOptionA: "",
      questionOptionB: "",
      questionOptionC: "",
      questionOptionD: "",
      questionOptionE: "",
      questionExplanation: ""
    }));
  };

  // Simulado Handlers (Add + Edit)
  const handleStartEditSimulado = (index: number) => {
    const s = simuladosList[index];
    if (!s) return;
    const isCE = s.type === "certo_errado";
    setFormData(prev => ({
      ...prev,
      simuladoStatement: s.statement || "",
      simuladoType: isCE ? "certo_errado" : "multipla_escolha_4",
      simuladoOptionA: isCE ? "" : (s.options[0] || ""),
      simuladoOptionB: isCE ? "" : (s.options[1] || ""),
      simuladoOptionC: isCE ? "" : (s.options[2] || ""),
      simuladoOptionD: isCE ? "" : (s.options[3] || ""),
      simuladoCorrectOption: (s.correctIndex !== undefined ? s.correctIndex : 0).toString(),
      simuladoExplanation: s.explanation || ""
    }));
    setEditingSimuladoIndex(index);
    setStudyToolTab("simulado");
  };

  const handleCancelEditSimulado = () => {
    setEditingSimuladoIndex(null);
    setFormData(prev => ({
      ...prev,
      simuladoStatement: "",
      simuladoOptionA: "",
      simuladoOptionB: "",
      simuladoOptionC: "",
      simuladoOptionD: "",
      simuladoExplanation: ""
    }));
  };

  // Helper Parser 3: Simulado (Questões Inéditas) (Item 7 - Importação em Lote & Certo/Errado)
  const handleParseBulkSimulados = () => {
    if (!bulkSimuladosText.trim()) {
      setStatusMessage("⚠️ Cole o texto das questões inéditas de simulado para converter!");
      return;
    }
    const blocks = bulkSimuladosText.split(/---|\n\n\n|===/).filter(b => b.trim());
    const newSimulados: any[] = [];
    const missingErrors: string[] = [];

    blocks.forEach((blockText, idx) => {
      const blockNum = idx + 1;
      const tipoMatch = blockText.match(/(?:TIPO|Tipo):\s*([^|\n]+)/i);
      let qType = tipoMatch ? tipoMatch[1].trim() : "multipla_escolha_4";

      const isCertoErrado = /certo\s*ou\s*errado|certo\/errado|certo_errado/i.test(qType) || 
        (!blockText.match(/A\)\s*/i) && /gabarito:\s*(certo|errado|c|e)/i.test(blockText));

      let statement = "";
      const statementMatch = blockText.match(/(?:ENUNCIADO|STATEMENT|Questao|Questão):\s*([\s\S]*?)(?=[A-D]\)|GABARITO:|$)/i);
      if (statementMatch) {
        statement = statementMatch[1].trim();
      } else {
        statement = blockText.split("\nA)")[0].replace(/^TIPO:[^\n]*\n/gi, "").trim();
      }

      // Validação de Item Obrigatório 1: ENUNCIADO
      if (!statement) {
        missingErrors.push(`Bloco ${blockNum}: falta o ENUNCIADO`);
        return;
      }

      // Validação de Item Obrigatório 2: GABARITO
      const gabMatch = blockText.match(/(?:GABARITO|RESPOSTA):\s*(Certo|Errado|[A-E])\b/i);
      if (!gabMatch) {
        missingErrors.push(`Bloco ${blockNum}: falta o GABARITO (ex: GABARITO: A ou GABARITO: Certo)`);
        return;
      }

      let options: string[] = [];
      if (isCertoErrado) {
        qType = "certo_errado";
        options = ["Certo", "Errado"];
      } else {
        const optAMatch = blockText.match(/A\)\s*([^\n]+)/i);
        const optBMatch = blockText.match(/B\)\s*([^\n]+)/i);
        const optCMatch = blockText.match(/C\)\s*([^\n]+)/i);
        const optDMatch = blockText.match(/D\)\s*([^\n]+)/i);

        if (optAMatch) options.push(optAMatch[1].trim());
        if (optBMatch) options.push(optBMatch[1].trim());
        if (optCMatch) options.push(optCMatch[1].trim());
        if (optDMatch) options.push(optDMatch[1].trim());

        // Validação de Item Obrigatório 3: 4 alternativas para Múltipla Escolha Inédita
        if (options.length < 4) {
          missingErrors.push(`Bloco ${blockNum}: múltipla escolha inédita exige as 4 alternativas (A a D)`);
          return;
        }
      }

      let correctIndex = 0;
      const g = gabMatch[1].toUpperCase();
      if (isCertoErrado) {
        if (g === "CERTO" || g === "C" || g === "A" || g === "1") correctIndex = 0;
        else if (g === "ERRADO" || g === "E" || g === "B" || g === "2") correctIndex = 1;
      } else {
        if (g === "A") correctIndex = 0;
        else if (g === "B") correctIndex = 1;
        else if (g === "C") correctIndex = 2;
        else if (g === "D") correctIndex = 3;
      }

      // Item OPCIONAL: GABARITO_COMENTADO / EXPLICACAO (Não impede a criação do simulado)
      const expMatch = blockText.match(/(?:GABARITO_COMENTADO|COMENTARIO|EXPLICACAO):\s*([\s\S]*?)$/i);
      const explanation = expMatch ? expMatch[1].trim() : "";

      newSimulados.push({
        id: Date.now() + idx,
        type: qType,
        statement,
        options,
        correctIndex,
        explanation
      });
    });

    if (newSimulados.length > 0) {
      setSimuladosList(prev => [...prev, ...newSimulados]);
      setBulkSimuladosText("");
      const warnStr = missingErrors.length > 0 ? ` (⚠️ Blocos com campos obrigatórios ausentes: ${missingErrors.join("; ")})` : "";
      setStatusMessage(`✅ ${newSimulados.length} Questão(ões) Inédita(s) de Simulado adicionada(s) com sucesso!${warnStr}`);
    } else {
      setStatusMessage(`⚠️ Nenhuma questão inédita convertida. Erros encontrados: ${missingErrors.join("; ")}`);
    }
  };

  const handleAddSingleSimulado = () => {
    if (!formData.simuladoStatement.trim()) {
      setStatusMessage("⚠️ Campo OBRIGATÓRIO ausente: Preencha o Enunciado da questão inédita!");
      return;
    }

    const isCertoErrado = formData.simuladoType === "certo_errado";
    let opts: string[] = [];

    if (isCertoErrado) {
      opts = ["Certo", "Errado"];
    } else {
      if (
        !formData.simuladoOptionA.trim() ||
        !formData.simuladoOptionB.trim() ||
        !formData.simuladoOptionC.trim() ||
        !formData.simuladoOptionD.trim()
      ) {
        setStatusMessage("⚠️ Campos OBRIGATÓRIOS ausentes: Preencha todas as 4 alternativas (A, B, C, D)!");
        return;
      }
      opts = [
        formData.simuladoOptionA.trim(),
        formData.simuladoOptionB.trim(),
        formData.simuladoOptionC.trim(),
        formData.simuladoOptionD.trim()
      ];
    }

    const targetId = editingSimuladoIndex !== null && simuladosList[editingSimuladoIndex]?.id ? simuladosList[editingSimuladoIndex].id : Date.now();
    const newSimulado = {
      id: targetId,
      type: isCertoErrado ? "certo_errado" : "multipla_escolha_4",
      statement: formData.simuladoStatement.trim(),
      options: opts,
      correctIndex: parseInt(formData.simuladoCorrectOption || "0", 10),
      explanation: formData.simuladoExplanation.trim()
    };

    if (editingSimuladoIndex !== null) {
      setSimuladosList(prev => prev.map((item, idx) => idx === editingSimuladoIndex ? newSimulado : item));
      setStatusMessage("✅ Questão inédita atualizada com sucesso!");
      setEditingSimuladoIndex(null);
    } else {
      setSimuladosList(prev => [...prev, newSimulado]);
      setStatusMessage("✅ Questão inédita de simulado adicionada à lista!");
    }

    setFormData(prev => ({
      ...prev,
      simuladoStatement: "",
      simuladoOptionA: "",
      simuladoOptionB: "",
      simuladoOptionC: "",
      simuladoOptionD: "",
      simuladoExplanation: ""
    }));
  };

  // Infographic Handlers (Add + Edit)
  const handleStartEditInfographic = (index: number) => {
    const info = infographicsList[index];
    if (!info) return;
    setFormData(prev => ({
      ...prev,
      infographicTitle: info.title || "",
      infographicSubtitle: info.subtitle || "",
      infographicSummary: info.summary || "",
      infographicUrl: info.url || "",
      infographicType: info.type || "resumo_visual"
    }));
    setInfographicCode(info.codeContent || "");
    setEditingInfographicIndex(index);
    setStudyToolTab("infographic");
  };

  const handleCancelEditInfographic = () => {
    setEditingInfographicIndex(null);
    setInfographicCode("");
    setFormData(prev => ({
      ...prev,
      infographicTitle: "",
      infographicSubtitle: "",
      infographicSummary: "",
      infographicUrl: ""
    }));
  };

  const handleAddInfographic = () => {
    if (!formData.infographicTitle && !infographicCode && !formData.infographicUrl) return;
    const targetId = editingInfographicIndex !== null && infographicsList[editingInfographicIndex]?.id ? infographicsList[editingInfographicIndex].id : Date.now();
    const newInfo = {
      id: targetId,
      title: formData.infographicTitle || "Infográfico Acoplado",
      subtitle: formData.infographicSubtitle || "Resumo Esquematizado",
      summary: formData.infographicSummary || "Conteúdo visual explicativo sobre os pontos chave.",
      type: formData.infographicType || "resumo_visual",
      url: formData.infographicUrl || "",
      codeContent: infographicCode,
      points: [
        "Revisão rápida de pontos de alta incidência",
        "Esquematização gráfica para memorização ativa"
      ]
    };

    if (editingInfographicIndex !== null) {
      setInfographicsList(prev => prev.map((item, idx) => idx === editingInfographicIndex ? newInfo : item));
      setStatusMessage("✅ Infográfico atualizado com sucesso!");
      setEditingInfographicIndex(null);
    } else {
      setInfographicsList(prev => [...prev, newInfo]);
      setStatusMessage("✅ Infográfico / Código adicionado à lista do artigo!");
    }

    setInfographicCode("");
    setFormData(prev => ({
      ...prev,
      infographicTitle: "",
      infographicSubtitle: "",
      infographicSummary: "",
      infographicUrl: ""
    }));
  };



  const handleSavePost = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(editingPostId ? "Atualizando artigo no Supabase..." : "Salvando novo post no Supabase...");

    // Fallback de segurança caso ainda existam comentários <!-- TITLE: --> / <!-- SUMMARY: --> / <!-- TAGS: --> / <!-- STUDY_DATA_JSON: --> no HTML
    const embeddedMeta = extractEmbeddedMetadataFromHtml(formData.content_html);
    const effectiveTitle = embeddedMeta.title || formData.title;
    const effectiveSlug =
      embeddedMeta.slug ||
      formData.slug ||
      (effectiveTitle ? slugifyArticleTitle(effectiveTitle) : "");
    const effectiveSummary = embeddedMeta.summary || formData.summary;
    const effectiveSubcategory = embeddedMeta.subcategory || formData.subcategory;
    const effectiveBanca = embeddedMeta.banca || formData.banca;
    const effectiveTagsStr =
      embeddedMeta.tags.length > 0 ? mergeTagsString(formData.tags, embeddedMeta.tags) : formData.tags;
    const effectiveStatus = formData.status || embeddedMeta.status || "published";
    const effectiveScheduledAt = formData.scheduled_at || embeddedMeta.scheduledAt || "";

    const mergedFlashcardsList =
      embeddedMeta.flashcards.length > 0
        ? mergeUniqueByKey(flashcardsList, embeddedMeta.flashcards, (fc) => String(fc.question || ""))
        : flashcardsList;
    const mergedQuestionsList =
      embeddedMeta.questions.length > 0
        ? mergeUniqueByKey(questionsList, embeddedMeta.questions, (q) => String(q.statement || ""))
        : questionsList;
    const mergedSimuladosList =
      embeddedMeta.simulados.length > 0
        ? mergeUniqueByKey(simuladosList, embeddedMeta.simulados, (s) => String(s.statement || ""))
        : simuladosList;
    const mergedInfographicsList =
      embeddedMeta.infographics.length > 0
        ? mergeUniqueByKey(infographicsList, embeddedMeta.infographics, (info) => String(info.title || ""))
        : infographicsList;

    let cleanContentHtml = cleanArticleHtmlForStorage(formData.content_html);

    // Calcula o tempo de leitura ANTES de anexar comentários de metadados/JSON
    const cleanText = cleanContentHtml.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    const wordCount = cleanText.split(/\s+/).filter(Boolean).length;
    const dynamicReadMinutes = Math.max(1, Math.ceil(wordCount / 200));
    const dynamicReadTime = `${dynamicReadMinutes} min de leitura`;

    if (effectiveTagsStr && effectiveTagsStr.trim().length > 0) {
      cleanContentHtml += `\n<!-- TAGS: ${effectiveTagsStr.trim()} -->`;
    }
    cleanContentHtml += `\n<!-- STATUS: ${effectiveStatus} -->`;
    if (effectiveStatus === "scheduled" && effectiveScheduledAt) {
      cleanContentHtml += `\n<!-- SCHEDULED_AT: ${effectiveScheduledAt} -->`;
    }

    // Embed Multi-Item Study Data JSON
    const studyDataJson = {
      flashcards: mergedFlashcardsList.length > 0 ? mergedFlashcardsList : (formData.flashcardQuestion ? [{ id: Date.now(), question: formData.flashcardQuestion, answer: formData.flashcardAnswer, category: formData.subcategory || "Geral" }] : []),
      questions: mergedQuestionsList.length > 0 ? mergedQuestionsList : (formData.questionStatement ? [{ id: Date.now(), banca: formData.questionBanca || formData.banca || "Cebraspe", ano: formData.questionAno || String(new Date().getFullYear()), orgao: formData.questionOrgao || "Concurso Público", type: formData.questionType || "multipla_escolha_5", statement: formData.questionStatement, options: formData.questionType === "certo_errado" ? ["Certo", "Errado"] : [formData.questionOptionA || "Opção A", formData.questionOptionB || "Opção B", formData.questionOptionC || "Opção C", formData.questionOptionD || "Opção D", formData.questionOptionE || "Opção E"], correctIndex: parseInt(formData.questionCorrectOption || "0", 10), explanation: formData.questionExplanation }] : []),
      simulados: mergedSimuladosList.length > 0 ? mergedSimuladosList : (formData.simuladoStatement ? [{ id: Date.now(), type: formData.simuladoType || "multipla_escolha_4", statement: formData.simuladoStatement, options: formData.simuladoType === "certo_errado" ? ["Certo", "Errado"] : [formData.simuladoOptionA || "Opção A", formData.simuladoOptionB || "Opção B", formData.simuladoOptionC || "Opção C", formData.simuladoOptionD || "Opção D"], correctIndex: parseInt(formData.simuladoCorrectOption || "0", 10), explanation: formData.simuladoExplanation }] : []),
      infographics: mergedInfographicsList.length > 0 ? mergedInfographicsList : (formData.infographicTitle ? [{ id: Date.now(), title: formData.infographicTitle, subtitle: formData.infographicSubtitle, summary: formData.infographicSummary, type: formData.infographicType, codeContent: infographicCode, points: ["Revisão rápida de alta incidência"] }] : [])
    };

    const studyDataB64Str = encodeURIComponent(JSON.stringify(studyDataJson));
    cleanContentHtml += `\n<!-- STUDY_DATA_JSON_B64: ${studyDataB64Str} -->`;

    const isPublishedBool = effectiveStatus === "published" || (
      effectiveStatus === "scheduled" && effectiveScheduledAt && new Date(effectiveScheduledAt) <= new Date()
    );

    let flashcardsCountAcc = studyDataJson.flashcards.length;
    let questionsCountAcc = studyDataJson.questions.length;
    let simuladosCountAcc = studyDataJson.simulados.length;
    let infographicsCountAcc = studyDataJson.infographics.length;

    const parsedTagsArray = (effectiveTagsStr || "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);

    const postPayload: any = {
      title: effectiveTitle,
      slug: effectiveSlug,
      category_slug: formData.category_slug,
      subcategory: effectiveSubcategory || null,
      banca: effectiveBanca || null,
      summary: effectiveSummary,
      content_html: cleanContentHtml,
      read_time: dynamicReadTime,
      featured_image: formData.featured_image,
      youtube_video_id: formData.youtube_video_id || null,
      is_published: isPublishedBool,
      admin_notes: formData.admin_notes || null,
      status: effectiveStatus,
      scheduled_at: effectiveStatus === "scheduled" && effectiveScheduledAt ? effectiveScheduledAt : null,
      tags: parsedTagsArray,
      study_data: studyDataJson,
      flashcards_count: flashcardsCountAcc,
      questions_count: questionsCountAcc,
      simulados_count: simuladosCountAcc,
      infographics_count: infographicsCountAcc,
      updated_at: new Date().toISOString()
    };

    const stripPhase3Columns = (payload: Record<string, any>) => {
      const legacy = { ...payload };
      delete legacy.status;
      delete legacy.scheduled_at;
      delete legacy.tags;
      delete legacy.study_data;
      delete legacy.flashcards_count;
      delete legacy.questions_count;
      delete legacy.simulados_count;
      delete legacy.infographics_count;
      return legacy;
    };

    let targetPostId = editingPostId;

    if (editingPostId) {
      let { error } = await supabase
        .from("posts")
        .update(postPayload)
        .eq("id", editingPostId);

      // Fallback automático caso as colunas estruturadas da Fase 3 ainda não tenham sido migradas
      if (error && error.message.toLowerCase().includes("column")) {
        const retryRes = await supabase
          .from("posts")
          .update(stripPhase3Columns(postPayload))
          .eq("id", editingPostId);
        error = retryRes.error;
      }

      if (error) {
        setStatusMessage(`❌ Erro ao atualizar: ${error.message}`);
        return;
      }
      setStatusMessage("✅ Artigo atualizado com sucesso no Supabase!");
    } else {
      let { data: insertedPost, error } = await supabase
        .from("posts")
        .insert([postPayload])
        .select()
        .single();

      // Fallback automático caso as colunas estruturadas da Fase 3 ainda não tenham sido migradas
      if (error && error.message.toLowerCase().includes("column")) {
        const retryRes = await supabase
          .from("posts")
          .insert([stripPhase3Columns(postPayload)])
          .select()
          .single();
        insertedPost = retryRes.data;
        error = retryRes.error;
      }

      if (error) {
        setStatusMessage(`❌ Erro ao salvar: ${error.message}`);
        return;
      }
      if (insertedPost) targetPostId = insertedPost.id;
      setStatusMessage("✅ Artigo publicado com sucesso no Supabase!");
    }

    // Sincroniza infográficos na tabela dedicada `post_infographics` (Fase 3, se já existir)
    if (targetPostId && studyDataJson.infographics.length > 0) {
      const infoRows = studyDataJson.infographics.map((info: any) => ({
        id: info.codeContent ? String(info.id) : `${targetPostId}_${info.id}`,
        post_id: targetPostId,
        title: info.title || "Infográfico",
        subtitle: info.subtitle || "",
        summary: info.summary || "",
        type: info.type || "resumo_visual",
        url: info.url || null,
        code_content: info.codeContent || null,
        metadata: {
          points: info.points || [],
          imageUrl: info.imageUrl,
          hotspots: info.hotspots,
          splitSlider: info.splitSlider,
        },
        updated_at: new Date().toISOString(),
      }));
      try {
        await supabase.from("post_infographics").upsert(infoRows, { onConflict: "id" });
      } catch {}
    }

    // Se o artigo usa uma subcategoria nova, salva automaticamente na tabela subcategories
    if (formData.subcategory?.trim()) {
      const subTrimmed = formData.subcategory.trim();
      try {
        supabase
          .from("subcategories")
          .insert([{ name: subTrimmed, category_slug: formData.category_slug || "estude" }])
          .then(() => {});
      } catch (e) {}
      if (!customSubcategories.includes(subTrimmed)) {
        setCustomSubcategories(prev => [...prev, subTrimmed]);
      }
    }

    // Revalidação sob demanda do cache Next.js (Home, Artigo e Sitemap)
    if (userSession?.access_token) {
      fetch("/api/admin/revalidate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userSession.access_token}`,
        },
        body: JSON.stringify({ slug: formData.slug }),
      }).catch(() => {});
    }

    // Limpa rascunho automático após salvar/publicar novo artigo com sucesso
    if (!editingPostId && typeof window !== "undefined") {
      localStorage.removeItem("blog_admin_autosave_draft");
      setHasSavedDraft(false);
      setAutoSaveMessage("");
    }

    if (typeof window !== "undefined") {
      try {
        sessionStorage.removeItem("cf_header_search_posts_v1");
        sessionStorage.removeItem("cf_header_subcats_v1");
      } catch {}
    }
    fetchPosts({ force: true });
    handleCancelEdit();
    setActiveTab("list");
  };

  const handleDeletePost = async (id: string) => {
    if (!confirm("Tem certeza que deseja excluir este artigo?")) return;
    const targetPost = posts.find((p) => p.id === id);
    await supabase.from("posts").delete().eq("id", id);
    if (userSession?.access_token) {
      fetch("/api/admin/revalidate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userSession.access_token}`,
        },
        body: JSON.stringify({ slug: targetPost?.slug || "" }),
      }).catch(() => {});
    }
    if (typeof window !== "undefined") {
      try {
        sessionStorage.removeItem("cf_header_search_posts_v1");
      } catch {}
    }
    fetchPosts({ force: true });
  };

  // Check if current logged-in user has admin privileges (verified via JWT app_metadata)
  const isAdminLoggedIn = isAdminUser(userSession?.user);

  if (isCheckingAuth || !isAdminLoggedIn) {
    return (
      <AdminAuthGate
        isCheckingAuth={isCheckingAuth}
        adminEmail={adminEmail}
        setAdminEmail={setAdminEmail}
        adminPassword={adminPassword}
        setAdminPassword={setAdminPassword}
        showPassword={showPassword}
        setShowPassword={setShowPassword}
        authError={authError}
        isSubmittingLogin={isSubmittingLogin}
        onSubmit={handleAdminLogin}
      />
    );
  }

  // IF LOGGED IN AS ADMIN -> SHOW FULL ADMIN DASHBOARD
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      
      {/* Top Admin User Bar */}
      <div className="p-4 rounded-2xl bg-slate-900 text-white flex flex-col sm:flex-row items-center justify-between gap-3 border border-slate-800 shadow-md">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 flex items-center justify-center">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm text-white">Sessão Admin Ativa:</span>
              <span className="px-2 py-0.5 rounded text-[10px] font-extrabold uppercase bg-emerald-500 text-slate-950">
                ADM CONFIRMADO
              </span>
            </div>
            <p className="text-xs text-slate-400 font-mono">
              {userSession.user.email}
            </p>
          </div>
        </div>

        <button
          onClick={handleAdminLogout}
          className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-red-950/80 hover:text-red-400 text-slate-300 border border-slate-700 text-xs font-semibold transition-colors flex items-center gap-1.5"
        >
          <LogOut className="w-3.5 h-3.5" /> Encerrar Sessão
        </button>
      </div>

      {/* Header Admin */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div>
          <Link
            href="/"
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-emerald-600 mb-2"
          >
            <ArrowLeft className="w-4 h-4" /> Voltar ao Portal
          </Link>
          <h1 className="text-3xl font-extrabold font-outfit text-slate-900 dark:text-white flex items-center gap-2">
            <LayoutDashboard className="w-8 h-8 text-emerald-500" />
            Painel de Administração
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Gerencie e publique conteúdos diretamente no banco de dados do Supabase.
          </p>
        </div>

        {/* Tab Switcher */}
        <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-900 p-1.5 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto max-w-full scrollbar-none">
          <button
            onClick={() => setActiveTab("list")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              activeTab === "list"
                ? "bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
            }`}
          >
            <FileText className="w-4 h-4" />
            Ver Todos ({posts.length})
          </button>
          
          <button
            onClick={() => {
              handleCancelEdit();
              setActiveTab("create");
            }}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              activeTab === "create" && !editingPostId
                ? "bg-emerald-600 text-white shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
            }`}
          >
            <Plus className="w-4 h-4" />
            Novo Artigo
          </button>

          <button
            onClick={() => setActiveTab("stats")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              activeTab === "stats"
                ? "bg-indigo-600 text-white shadow-md"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            Estatísticas do Blog
          </button>

          <button
            onClick={() => setActiveTab("categories")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              activeTab === "categories"
                ? "bg-purple-600 text-white shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
            }`}
          >
            <FolderTree className="w-4 h-4" />
            Disciplinas & Subcategorias
          </button>

          <button
            onClick={() => setActiveTab("ai_prompt")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              activeTab === "ai_prompt"
                ? "bg-teal-600 text-white shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
            }`}
          >
            <BrainCircuit className="w-4 h-4" />
            Prompt de IA (Semântico)
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className={`p-4 rounded-xl text-xs font-bold border ${
          statusMessage.includes("✅") 
            ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400" 
            : "bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400"
        }`}>
          {statusMessage}
        </div>
      )}

      {/* TAB 1: LIST POSTS */}
      {activeTab === "list" && (() => {
        const getPostStatus = (p: DbPost): "published" | "draft" | "review" | "scheduled" => {
          if (p.status === "published" || p.status === "draft" || p.status === "review" || p.status === "scheduled") {
            return p.status;
          }
          let status: any = p.is_published ? "published" : "draft";
          if (p.content_html) {
            const sMatch = p.content_html.match(/<!-- STATUS: ([\s\S]*?) -->/i);
            if (sMatch && sMatch[1]) status = sMatch[1].trim();
          }
          return status;
        };

        const statusCounts = {
          all: posts.length,
          published: posts.filter(p => getPostStatus(p) === "published").length,
          draft: posts.filter(p => getPostStatus(p) === "draft").length,
          review: posts.filter(p => getPostStatus(p) === "review").length,
          scheduled: posts.filter(p => getPostStatus(p) === "scheduled").length,
        };

        const filteredPosts = posts.filter(p => {
          const status = getPostStatus(p);
          if (selectedStatusFilter !== "all" && status !== selectedStatusFilter) return false;
          if (selectedCategoryFilter !== "all" && p.category_slug !== selectedCategoryFilter) return false;
          if (selectedBancaFilter !== "all") {
            const filterTarget = selectedBancaFilter.toLowerCase();
            const sub = (p.subcategory || "").toLowerCase();
            const banca = (p.banca || "").toLowerCase();
            if (!sub.includes(filterTarget) && !banca.includes(filterTarget)) return false;
          }
          if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase().trim();
            const titleMatch = p.title.toLowerCase().includes(q);
            const slugMatch = p.slug.toLowerCase().includes(q);
            const bancaMatch = (p.banca || "").toLowerCase().includes(q);
            const subMatch = (p.subcategory || "").toLowerCase().includes(q);
            const sumMatch = (p.summary || "").toLowerCase().includes(q);
            if (!titleMatch && !slugMatch && !bancaMatch && !subMatch && !sumMatch) return false;
          }
          return true;
        }).sort((a, b) => {
          if (sortBy === "newest") {
            const timeA = new Date(a.updated_at || a.created_at || 0).getTime();
            const timeB = new Date(b.updated_at || b.created_at || 0).getTime();
            return timeB - timeA;
          }
          if (sortBy === "oldest") {
            const timeA = new Date(a.created_at || a.updated_at || 0).getTime();
            const timeB = new Date(b.created_at || b.updated_at || 0).getTime();
            return timeA - timeB;
          }
          if (sortBy === "title_asc") return a.title.localeCompare(b.title, "pt-BR");
          return 0;
        });

        const renderPostDate = (post: DbPost) => {
          const created = post.created_at ? new Date(post.created_at) : null;
          const updated = post.updated_at ? new Date(post.updated_at) : null;
          
          // Verifica se houve modificação real (mais de 1 minuto após criação)
          const isModified = updated && created && (updated.getTime() - created.getTime() > 60000);

          if (isModified && updated) {
            return (
              <div className="space-y-0.5" title={`Atualizado: ${updated.toLocaleString("pt-BR")}\nCriado: ${created ? created.toLocaleString("pt-BR") : "-"}`}>
                <div className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap">
                  <Clock className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>{updated.toLocaleDateString("pt-BR")}</span>
                  <span className="text-[10px] text-slate-400 font-normal">
                    {updated.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </div>
                <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                  <span>Modificado</span>
                  {created && (
                    <span className="text-slate-400 font-normal">
                      • Criado: {created.toLocaleDateString("pt-BR")}
                    </span>
                  )}
                </div>
              </div>
            );
          }

          if (created) {
            return (
              <div className="space-y-0.5" title={`Criado em: ${created.toLocaleString("pt-BR")}`}>
                <div className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap">
                  <Calendar className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                  <span>{created.toLocaleDateString("pt-BR")}</span>
                  <span className="text-[10px] text-slate-400 font-normal">
                    {created.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 font-medium">
                  Criação original
                </div>
              </div>
            );
          }

          return <span className="text-slate-400 text-xs">-</span>;
        };

        return (
          <div className="space-y-4">
            {/* RICH FILTER & SEARCH CONTROL BAR */}
            <div className="bg-white dark:bg-[#111827] p-5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-4 shadow-xs">
              
              {/* Status Pills / Quick Filter Row */}
              <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-100 dark:border-slate-800/80 pb-4">
                <div className="flex items-center gap-1.5 flex-wrap text-xs font-bold">
                  <span className="text-slate-400 uppercase text-[10px] tracking-wider mr-1 hidden sm:inline">Status:</span>
                  <button
                    type="button"
                    onClick={() => setSelectedStatusFilter("all")}
                    className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                      selectedStatusFilter === "all"
                        ? "bg-slate-900 dark:bg-white text-white dark:text-slate-950 shadow-xs"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                    }`}
                  >
                    Todos ({statusCounts.all})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedStatusFilter("published")}
                    className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                      selectedStatusFilter === "published"
                        ? "bg-emerald-600 text-white shadow-xs"
                        : "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 hover:bg-emerald-100"
                    }`}
                  >
                    Publicados ({statusCounts.published})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedStatusFilter("draft")}
                    className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                      selectedStatusFilter === "draft"
                        ? "bg-slate-700 text-white shadow-xs"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                    }`}
                  >
                    Rascunhos ({statusCounts.draft})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedStatusFilter("review")}
                    className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                      selectedStatusFilter === "review"
                        ? "bg-amber-500 text-slate-950 shadow-xs"
                        : "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-500/20 hover:bg-amber-100"
                    }`}
                  >
                    Em Revisão ({statusCounts.review})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedStatusFilter("scheduled")}
                    className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
                      selectedStatusFilter === "scheduled"
                        ? "bg-purple-600 text-white shadow-xs"
                        : "bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-400 border border-purple-500/20 hover:bg-purple-100"
                    }`}
                  >
                    Agendados ({statusCounts.scheduled})
                  </button>
                </div>

                {/* Reset Filters button */}
                {(searchQuery || selectedStatusFilter !== "all" || selectedCategoryFilter !== "all" || selectedBancaFilter !== "all") && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSelectedStatusFilter("all");
                      setSelectedCategoryFilter("all");
                      setSelectedBancaFilter("all");
                      setSortBy("newest");
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                    title="Limpar todos os filtros de busca"
                  >
                    <X className="w-3.5 h-3.5" /> Limpar Filtros
                  </button>
                )}
              </div>

              {/* Search Inputs and Dropdowns Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                
                {/* Real-time Text Search Input */}
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar por título, slug ou banca..."
                    className="w-full pl-9 pr-8 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Category Selector */}
                <div>
                  <select
                    value={selectedCategoryFilter}
                    onChange={(e) => setSelectedCategoryFilter(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                  >
                    <option value="all">Todas as Categorias</option>
                    <option value="estude">Estude (AFO, Direito, etc)</option>
                    <option value="aprenda">Aprenda</option>
                    <option value="estude-comigo">Estude Comigo</option>
                    <option value="informe-se">Informe-se</option>
                    <option value="rotina">Rotina</option>
                  </select>
                </div>

                {/* Banca / Subcategory Filter */}
                <div>
                  <select
                    value={selectedBancaFilter}
                    onChange={(e) => setSelectedBancaFilter(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                  >
                    <option value="all">Todas as Disciplinas / Bancas</option>
                    {Array.from(new Set([
                      ...customSubcategories,
                      ...posts.map(p => p.subcategory).filter((s): s is string => Boolean(s))
                    ])).sort((a, b) => a.localeCompare(b, "pt-BR")).map(sub => (
                      <option key={sub} value={sub}>{sub}</option>
                    ))}
                  </select>
                </div>

                {/* Sort Selector */}
                <div>
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                  >
                    <option value="newest">Mais Recentes Primeiro</option>
                    <option value="oldest">Mais Antigos Primeiro</option>
                    <option value="title_asc">Título (A-Z)</option>
                  </select>
                </div>

              </div>

              {/* Results Count Footer + Manual Refresh */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-1">
                <span>
                  Exibindo <strong className="text-slate-900 dark:text-white font-bold">{filteredPosts.length}</strong> de <strong className="text-slate-900 dark:text-white font-bold">{posts.length}</strong> artigos cadastrados
                </span>
                <div className="flex items-center gap-2.5">
                  {lastSyncedAt && (
                    <span className="text-[11px] text-slate-400">
                      Cache ativo • sincronizado às{" "}
                      {new Date(lastSyncedAt).toLocaleTimeString("pt-BR", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={isRefreshingPosts || loading}
                    onClick={() => fetchPosts({ force: true })}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-500/15 text-slate-700 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 border border-slate-200 dark:border-slate-700 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                    title="Forçar atualização da lista diretamente do Supabase"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingPosts ? "animate-spin text-emerald-500" : ""}`} />
                    <span>{isRefreshingPosts ? "Atualizando..." : "Atualizar"}</span>
                  </button>
                </div>
              </div>

            </div>

            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500">Carregando artigos do Supabase...</div>
            ) : filteredPosts.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 bg-white dark:bg-[#111827] rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2">
                <p className="font-bold text-slate-800 dark:text-slate-200">Nenhum artigo encontrado com os filtros aplicados.</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setSelectedStatusFilter("all");
                    setSelectedCategoryFilter("all");
                    setSelectedBancaFilter("all");
                  }}
                  className="text-xs text-emerald-600 dark:text-emerald-400 font-bold underline cursor-pointer"
                >
                  Limpar Filtros e Ver Todos
                </button>
              </div>
            ) : (
              <div className="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm text-slate-700 dark:text-slate-300">
                    <thead className="bg-slate-50 dark:bg-slate-900/60 text-xs font-bold text-slate-500 uppercase border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="px-6 py-3.5">Título / Slug</th>
                        <th className="px-6 py-3.5">Categoria</th>
                        <th className="px-6 py-3.5">Subcat / Banca</th>
                        <th className="px-6 py-3.5">Data</th>
                        <th className="px-6 py-3.5">Status</th>
                        <th className="px-6 py-3.5 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {filteredPosts.map((post) => (
                        <tr key={post.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-900/40">
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-2 flex-wrap">
                              <div className="font-bold text-slate-900 dark:text-white font-outfit">
                                {post.title}
                              </div>
                              {post.admin_notes && post.admin_notes.trim().length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenNotesModal(post)}
                                  className="inline-flex items-center gap-1 text-[10px] font-extrabold text-purple-600 dark:text-purple-400 bg-purple-500/10 px-2 py-0.5 rounded-lg border border-purple-500/30 hover:bg-purple-500/20 transition-all cursor-pointer shrink-0"
                                  title="Ver / Editar Nota de Ajuste"
                                >
                                  <StickyNote className="w-3 h-3 text-purple-500" /> Nota de Ajuste
                                </button>
                              )}
                            </div>
                            <div className="text-xs text-slate-400 font-mono">
                              /artigo/{post.slug}
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                              {post.category_slug}
                            </span>
                          </td>
                          <td className="px-6 py-4 text-xs">
                            {post.subcategory || post.banca ? (
                              <div className="space-y-1">
                                {post.subcategory && (
                                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                                    {post.subcategory}
                                  </div>
                                )}
                                {post.banca && (
                                  <div className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700/80">
                                    Banca {post.banca.replace(/^banca\s+/i, "")}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="px-6 py-4 text-xs">
                            {renderPostDate(post)}
                          </td>
                          <td className="px-6 py-4">
                            {(() => {
                              const status = getPostStatus(post);
                              let schedAt = post.scheduled_at || "";
                              if (!schedAt && post.content_html) {
                                const scMatch = post.content_html.match(/<!-- SCHEDULED_AT: ([\s\S]*?) -->/i);
                                if (scMatch && scMatch[1]) schedAt = scMatch[1].trim();
                              }

                              if (status === "published") {
                                return (
                                  <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-1 rounded-lg border border-emerald-500/30">
                                    <CheckCircle2 className="w-3.5 h-3.5" /> Publicado
                                  </span>
                                );
                              } else if (status === "review") {
                                return (
                                  <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-2.5 py-1 rounded-lg border border-amber-500/30">
                                    <Clock className="w-3.5 h-3.5" /> Em Revisão
                                  </span>
                                );
                              } else if (status === "scheduled") {
                                return (
                                  <span className="inline-flex items-center gap-1 text-xs font-bold text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/60 px-2.5 py-1 rounded-lg border border-purple-500/30">
                                    <Calendar className="w-3.5 h-3.5" /> Agendado ({schedAt ? new Date(schedAt).toLocaleDateString("pt-BR") : "Data"})
                                  </span>
                                );
                              } else {
                                return (
                                  <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700">
                                    <FileEdit className="w-3.5 h-3.5" /> Rascunho
                                  </span>
                                );
                              }
                            })()}
                          </td>
                          <td className="px-6 py-4 text-right space-x-2">
                            <button
                              type="button"
                              onClick={() => handleOpenNotesModal(post)}
                              className={`inline-flex items-center p-2 rounded-lg transition-colors cursor-pointer ${
                                post.admin_notes && post.admin_notes.trim().length > 0
                                  ? "text-purple-600 dark:text-purple-400 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30"
                                  : "text-slate-500 hover:text-purple-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                              }`}
                              title={post.admin_notes ? "Ver / Editar Nota de Ajuste" : "Adicionar Nota de Ajuste ao Artigo"}
                            >
                              <StickyNote className="w-4 h-4" />
                            </button>
                            <Link
                              href={`/artigo/${post.slug}`}
                              target="_blank"
                              className="inline-flex items-center p-2 rounded-lg text-slate-500 hover:text-emerald-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="Ver no site"
                            >
                              <Eye className="w-4 h-4" />
                            </Link>
                            <button
                              type="button"
                              disabled={loadingEditPostId === post.id}
                              onClick={() => handleStartEditPost(post)}
                              className="inline-flex items-center p-2 rounded-lg text-slate-500 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
                              title="Editar artigo"
                            >
                              {loadingEditPostId === post.id ? (
                                <RefreshCw className="w-4 h-4 animate-spin text-amber-500" />
                              ) : (
                                <Pencil className="w-4 h-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeletePost(post.id)}
                              className="inline-flex items-center p-2 rounded-lg text-slate-500 hover:text-red-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="Excluir post"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* TAB 2: CREATE / EDIT POST FORM */}
      {activeTab === "create" && (
        <form onSubmit={handleSavePost} className="bg-white dark:bg-[#111827] p-8 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-6 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <h2 className="text-xl font-bold font-outfit text-slate-900 dark:text-white flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-amber-500" />
              {editingPostId ? "Editar Artigo Existente" : "Novo Artigo com Ferramentas de Estudo Ativo"}
            </h2>
            <div className="flex items-center gap-2.5 shrink-0">
              {editingPostId && (
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-xs hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <XCircle className="w-4 h-4" /> Cancelar Edição
                </button>
              )}
              <button
                type="submit"
                className="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-md transition-all flex items-center gap-2 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                {editingPostId ? "Salvar Alterações no Artigo" : "Publicar Artigo no Blog"}
              </button>
            </div>
          </div>

          {/* Auto-Save Draft Banner */}
          {hasSavedDraft && !editingPostId && (
            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 font-medium">
                <History className="w-4 h-4 text-amber-500 shrink-0 animate-bounce" />
                <span>
                  <strong>Rascunho Automático Encontrado!</strong> Existe uma versão salva automaticamente no seu computador. Deseja recuperar seu trabalho?
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleRestoreAutoSaveDraft}
                  className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold shadow-xs transition-all cursor-pointer"
                >
                  Restaurar Rascunho
                </button>
                <button
                  type="button"
                  onClick={handleDiscardAutoSaveDraft}
                  className="px-3.5 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 text-slate-700 dark:text-slate-300 font-bold transition-all cursor-pointer"
                >
                  Descartar
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Título do Artigo</label>
              <input
                type="text"
                required
                value={formData.title}
                onChange={handleTitleChange}
                placeholder="Ex: Lei 8.112/90 Esquematizada para Concursos"
                className="w-full px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-medium text-slate-900 dark:text-white"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300">URL Amigável (Slug)</label>
              <input
                type="text"
                required
                value={formData.slug}
                onChange={(e) => setFormData({ ...formData, slug: e.target.value })}
                className="w-full px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-mono text-slate-600 dark:text-slate-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Categoria Principais</label>
              <select
                value={formData.category_slug}
                onChange={(e) => setFormData({ ...formData, category_slug: e.target.value })}
                className="w-full px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-medium text-slate-900 dark:text-white"
              >
                <option value="estude">Estude (Disciplinas)</option>
                <option value="aprenda">Aprenda (Técnicas)</option>
                <option value="estude-comigo">Estude comigo (YouTube)</option>
                <option value="informe-se">Informe-se (Editais)</option>
                <option value="rotina">Rotina (Organização & Foco)</option>
              </select>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                <span>Subcategoria / Matéria</span>
                <span className="text-[10px] text-purple-500 font-semibold">📚 Selecione ou Digite</span>
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={Array.from(new Set([...customSubcategories, ...posts.map(p => p.subcategory).filter((s): s is string => Boolean(s))])).includes(formData.subcategory) ? formData.subcategory : "custom"}
                  onChange={(e) => {
                    if (e.target.value !== "custom") {
                      setFormData({ ...formData, subcategory: e.target.value });
                    }
                  }}
                  className="sm:w-1/2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-900 dark:text-white cursor-pointer"
                >
                  <option value="" disabled>Selecione uma disciplina existente...</option>
                  {Array.from(new Set([
                    ...customSubcategories,
                    ...posts.map(p => p.subcategory).filter((s): s is string => Boolean(s))
                  ])).sort((a, b) => a.localeCompare(b, "pt-BR")).map((sub, idx) => (
                    <option key={idx} value={sub}>{sub}</option>
                  ))}
                  <option value="custom">✍️ Digitar outra disciplina / subcategoria...</option>
                </select>

                <input
                  type="text"
                  value={formData.subcategory}
                  onChange={(e) => setFormData({ ...formData, subcategory: e.target.value })}
                  placeholder="Ex: AFO, Direito Constitucional..."
                  className="flex-1 px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-medium text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Banca Examinadora (Opcional)</label>
              <input
                type="text"
                value={formData.banca}
                onChange={(e) => setFormData({ ...formData, banca: e.target.value })}
                placeholder="Ex: Cebraspe / FGV"
                className="w-full px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-medium text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {/* Pilar 4: Editorial Status & Scheduling Selector */}
          <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-3 shadow-xs">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-outfit text-sm">
                <Clock className="w-4 h-4 text-emerald-500" /> Status de Publicação (Workflow Editorial)
              </span>
              {autoSaveMessage && (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1.5 bg-emerald-500/10 px-2.5 py-1 rounded-lg border border-emerald-500/20">
                  <RefreshCw className="w-3 h-3 animate-spin text-emerald-500" /> {autoSaveMessage}
                </span>
              )}
            </label>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <button
                type="button"
                onClick={() => setFormData({ ...formData, status: "published" })}
                className={`p-3 rounded-xl border text-xs font-bold transition-all flex flex-col items-center justify-center gap-1.5 cursor-pointer ${
                  formData.status === "published"
                    ? "bg-emerald-600 text-white border-emerald-600 shadow-md scale-[1.02]"
                    : "bg-white dark:bg-[#0F172A] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-500/60"
                }`}
              >
                <CheckCircle2 className="w-4.5 h-4.5" />
                <span>🟢 Publicado</span>
              </button>

              <button
                type="button"
                onClick={() => setFormData({ ...formData, status: "draft" })}
                className={`p-3 rounded-xl border text-xs font-bold transition-all flex flex-col items-center justify-center gap-1.5 cursor-pointer ${
                  formData.status === "draft"
                    ? "bg-slate-700 text-white border-slate-700 shadow-md scale-[1.02]"
                    : "bg-white dark:bg-[#0F172A] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-500/60"
                }`}
              >
                <FileEdit className="w-4.5 h-4.5" />
                <span>📝 Rascunho</span>
              </button>

              <button
                type="button"
                onClick={() => setFormData({ ...formData, status: "review" })}
                className={`p-3 rounded-xl border text-xs font-bold transition-all flex flex-col items-center justify-center gap-1.5 cursor-pointer ${
                  formData.status === "review"
                    ? "bg-amber-500 text-slate-950 border-amber-500 shadow-md scale-[1.02]"
                    : "bg-white dark:bg-[#0F172A] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-amber-500/60"
                }`}
              >
                <Clock className="w-4.5 h-4.5" />
                <span>⏳ Em Revisão</span>
              </button>

              <button
                type="button"
                onClick={() => setFormData({ ...formData, status: "scheduled" })}
                className={`p-3 rounded-xl border text-xs font-bold transition-all flex flex-col items-center justify-center gap-1.5 cursor-pointer ${
                  formData.status === "scheduled"
                    ? "bg-purple-600 text-white border-purple-600 shadow-md scale-[1.02]"
                    : "bg-white dark:bg-[#0F172A] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-purple-500/60"
                }`}
              >
                <Calendar className="w-4.5 h-4.5" />
                <span>📅 Agendado</span>
              </button>
            </div>

            {formData.status === "scheduled" && (
              <div className="pt-2 space-y-1.5 bg-purple-500/5 p-3 rounded-xl border border-purple-500/20">
                <label className="text-xs font-bold text-purple-600 dark:text-purple-400 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4" /> Escolha a Data e Hora para Publicação Automática:
                </label>
                <input
                  type="datetime-local"
                  required
                  value={formData.scheduled_at}
                  onChange={(e) => setFormData({ ...formData, scheduled_at: e.target.value })}
                  className="w-full px-4 py-2.5 rounded-xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
              </div>
            )}
          </div>

          {/* Tags Input Field */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
              <span>Tags do Artigo / Palavras-Chave Relacionadas (separadas por vírgula)</span>
              <span className="text-[10px] text-purple-500 font-semibold">🏷️ SEO & Busca</span>
            </label>
            <input
              type="text"
              value={formData.tags}
              onChange={(e) => setFormData({ ...formData, tags: e.target.value })}
              placeholder="Ex: CF/88, Direitos Fundamentais, Artigo 5, Cebraspe, Estatuto dos Servidores"
              className="w-full px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-medium text-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                <span>Imagem Destacada (Capa do Artigo)</span>
                <span className="text-[10px] text-emerald-500 font-semibold">🖼️ Capa Principal</span>
              </label>
              
              <div className="flex gap-2">
                <input
                  type="text"
                  value={formData.featured_image}
                  onChange={(e) => setFormData({ ...formData, featured_image: e.target.value })}
                  placeholder="Cole o link ou clique ao lado para escolher do PC ➔"
                  className="flex-1 px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-medium text-slate-900 dark:text-white"
                />
                
                <label className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer shadow-sm transition-all flex items-center gap-1.5 shrink-0">
                  <Upload className="w-4 h-4" />
                  <span>Escolher do PC</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFeaturedImageFileChange}
                    className="hidden"
                  />
                </label>
              </div>

              {formData.featured_image && (
                <div className="pt-1 flex items-center gap-2">
                  <img
                    src={formData.featured_image}
                    alt="Pré-visualização da Capa"
                    className="h-10 w-16 rounded-lg object-cover border border-slate-200 dark:border-slate-800 shadow-sm"
                  />
                  <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                    ✓ Capa Carregada (Pronta para Publicação)
                  </span>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                <span>ID do Vídeo do YouTube (Opcional)</span>
                <span className="text-[10px] text-red-500 font-semibold">▶️ YouTube Embed</span>
              </label>
              <input
                type="text"
                value={formData.youtube_video_id}
                onChange={(e) => setFormData({ ...formData, youtube_video_id: e.target.value })}
                placeholder="Ex: dQw4w9WgXcQ (Apenas o código ID final do link)"
                className="w-full px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-medium text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Resumo Chamativo (Summary)</label>
            <textarea
              rows={2}
              required
              value={formData.summary}
              onChange={(e) => setFormData({ ...formData, summary: e.target.value })}
              placeholder="Resumo didático para o card da Home Page..."
              className="w-full px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-medium text-slate-900 dark:text-white"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
              <span>Conteúdo Completo do Artigo (Editor Visual WYSIWYG)</span>
              <span className="text-[10px] text-emerald-500 font-semibold">✨ Pilar 1 Ativo</span>
            </label>
            <RichTextEditor
              value={formData.content_html}
              onChange={handleEditorContentChange}
            />
          </div>

          {/* Section: Notas de Revisão & Ajustes Internos */}
          <div className="p-5 rounded-3xl bg-purple-950/20 dark:bg-purple-950/30 border border-purple-500/30 space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-extrabold text-purple-600 dark:text-purple-400 flex items-center gap-2">
                <StickyNote className="w-4 h-4 text-purple-500" />
                <span>📌 Notas de Revisão & Ajustes Internos (Autor / Equipe ADM)</span>
              </label>
              <span className="text-[10px] text-purple-400 font-semibold uppercase">Uso Interno Exclusivo</span>
            </div>
            <textarea
              rows={3}
              value={formData.admin_notes || ""}
              onChange={(e) => setFormData({ ...formData, admin_notes: e.target.value })}
              placeholder="Anote aqui observações da equipe, jurisprudências a atualizar, questões pendentes ou sugestões de melhorias para este artigo..."
              className="w-full px-4 py-2.5 rounded-2xl bg-white dark:bg-[#0B0F19] border border-purple-500/20 text-xs font-medium text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
          </div>

          {/* Section: Painel Completo de Cadastro de Ferramentas de Estudo */}
          <div className="p-5 sm:p-6 rounded-3xl bg-slate-900 text-white border border-slate-800 space-y-5 shadow-xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-sm font-extrabold font-outfit text-white tracking-wide flex items-center gap-2">
                  <BrainCircuit className="w-5 h-5 text-amber-400" /> Painel de Cadastro das Ferramentas de Estudo
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Adicione Flashcards, Questões de Concursos, Simulados Inéditos e Infográficos acoplados a este artigo.
                </p>
              </div>

              {/* Selector Tabs */}
              <div className="flex flex-wrap items-center gap-1.5 bg-slate-950 p-1.5 rounded-2xl border border-slate-800">
                <button
                  type="button"
                  onClick={() => setStudyToolTab("flashcards")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                    studyToolTab === "flashcards"
                      ? "bg-amber-500 text-slate-950 shadow-md"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" /> Flashcards
                </button>

                <button
                  type="button"
                  onClick={() => setStudyToolTab("questions")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                    studyToolTab === "questions"
                      ? "bg-emerald-500 text-slate-950 shadow-md"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  <HelpCircle className="w-3.5 h-3.5" /> Questões
                </button>

                <button
                  type="button"
                  onClick={() => setStudyToolTab("simulado")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                    studyToolTab === "simulado"
                      ? "bg-blue-500 text-white shadow-md"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  <Target className="w-3.5 h-3.5" /> Simulado
                </button>

                <button
                  type="button"
                  onClick={() => setStudyToolTab("infographic")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                    studyToolTab === "infographic"
                      ? "bg-purple-600 text-white shadow-md"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" /> Infográfico
                </button>
              </div>
            </div>

            {/* TAB 1: FLASHCARDS (Item 5: Múltiplos Flashcards por Texto) */}
            {studyToolTab === "flashcards" && (
              <div className="space-y-5 animate-in fade-in duration-200">
                <div className="flex items-center justify-between text-xs text-amber-400 font-bold border-b border-slate-800 pb-2">
                  <span className="flex items-center gap-1.5"><Layers className="w-4 h-4" /> Editor de Flashcards (Memorização Ativa)</span>
                  <span>{flashcardsList.length} card(s) cadastrado(s)</span>
                </div>

                {/* Bulk Import Box */}
                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-extrabold text-amber-400 flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5" /> Importador de Flashcards em Lote por Texto
                    </label>
                    <p className="text-[11px] text-slate-300">
                      Cole um bloco de texto com a estrutura <strong>P: Pergunta</strong> e <strong>R: Resposta</strong> (separe com <strong>---</strong> entre os cards):
                    </p>
                  </div>
                  <textarea
                    rows={4}
                    value={bulkFlashcardsText}
                    onChange={(e) => setBulkFlashcardsText(e.target.value)}
                    placeholder={`P: Qual o prazo prescricional para sanções disciplinares?\nR: 5 anos para demissão e 2 anos para suspensão.\n---\nP: Qual o princípio da unidade orçamentária?\nR: O orçamento deve ser uno para cada ente da federação.`}
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-amber-500/30 text-xs font-mono text-amber-200 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  <button
                    type="button"
                    onClick={handleParseBulkFlashcards}
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition-all flex items-center gap-1.5 cursor-pointer shadow-md"
                  >
                    <Sparkles className="w-4 h-4" /> ⚡ Converter & Importar Lote de Flashcards
                  </button>
                </div>

                {/* Manual Add Card */}
                <div className="space-y-3 pt-2 border-t border-slate-800">
                  <span className="text-xs font-bold text-slate-300">Ou Adicionar Flashcard Individual:</span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-400">Pergunta do Flashcard</label>
                      <input
                        type="text"
                        value={formData.flashcardQuestion}
                        onChange={(e) => setFormData({ ...formData, flashcardQuestion: e.target.value })}
                        placeholder="Ex: Qual o prazo de impugnação do edital?"
                        className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-400">Resposta (Gabarito)</label>
                      <input
                        type="text"
                        value={formData.flashcardAnswer}
                        onChange={(e) => setFormData({ ...formData, flashcardAnswer: e.target.value })}
                        placeholder="Ex: Até 3 dias úteis antes da abertura da sessão."
                        className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAddSingleFlashcard}
                      className={`px-4 py-2 rounded-xl text-white font-bold text-xs transition-all flex items-center gap-1.5 cursor-pointer ${
                        editingFlashcardIndex !== null
                          ? "bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-md font-black"
                          : "bg-slate-800 hover:bg-slate-700"
                      }`}
                    >
                      {editingFlashcardIndex !== null ? (
                        <>
                          <Pencil className="w-4 h-4 text-slate-950" /> ✏️ Salvar Alterações no Flashcard
                        </>
                      ) : (
                        <>
                          <Plus className="w-4 h-4 text-amber-400" /> + Adicionar Flashcard à Lista
                        </>
                      )}
                    </button>

                    {editingFlashcardIndex !== null && (
                      <button
                        type="button"
                        onClick={handleCancelEditFlashcard}
                        className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs transition-all cursor-pointer"
                      >
                        Cancelar Edição
                      </button>
                    )}
                  </div>
                </div>

                {/* Cards List Preview */}
                {flashcardsList.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-800">
                    <span className="text-xs font-bold text-amber-400">Flashcards Acoplados ao Artigo ({flashcardsList.length}):</span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-48 overflow-y-auto pr-1">
                      {flashcardsList.map((fc, i) => (
                        <div
                          key={fc.id || i}
                          className={`p-3 rounded-xl bg-slate-950 border transition-all flex items-start justify-between gap-2 text-xs ${
                            editingFlashcardIndex === i
                              ? "border-amber-500 ring-2 ring-amber-500/50 shadow-lg"
                              : "border-slate-800"
                          }`}
                        >
                          <div className="space-y-1 flex-1 pr-2">
                            <p className="font-bold text-amber-300">P: {fc.question}</p>
                            <p className="text-slate-300">R: {fc.answer}</p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleStartEditFlashcard(i)}
                              title="Editar este flashcard"
                              className="p-1 rounded-lg bg-amber-500/10 hover:bg-amber-500/30 text-amber-400 font-bold transition-all cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setFlashcardsList(flashcardsList.filter((_, idx) => idx !== i));
                                if (editingFlashcardIndex === i) handleCancelEditFlashcard();
                              }}
                              title="Excluir este flashcard"
                              className="p-1 rounded-lg bg-red-500/10 hover:bg-red-500/30 text-red-400 font-bold transition-all cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: QUESTÕES DE CONCURSO (Item 6: 3 Tipos + Banca, Ano, Órgão + Importação) */}
            {studyToolTab === "questions" && (
              <div className="space-y-5 animate-in fade-in duration-200">
                <div className="flex items-center justify-between text-xs text-emerald-400 font-bold border-b border-slate-800 pb-2">
                  <span className="flex items-center gap-1.5"><HelpCircle className="w-4 h-4" /> Questões de Provas Pretéritas (Concursos)</span>
                  <span>{questionsList.length} questão(ões) cadastrada(s)</span>
                </div>

                {/* Bulk Question Import */}
                <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-extrabold text-emerald-400 flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5" /> Importador Inteligente de Questão de Concurso por Texto
                    </label>
                    <p className="text-[11px] text-slate-300">
                      Cole o texto da questão com <strong>ENUNCIADO</strong>, <strong>GABARITO</strong> e opções (<strong>A-E</strong> ou <strong>Certo/Errado</strong>). <span className="text-emerald-400 font-bold">(💡 GABARITO_COMENTADO é opcional)</span>:
                    </p>
                  </div>
                  <textarea
                    rows={5}
                    value={bulkQuestionsText}
                    onChange={(e) => setBulkQuestionsText(e.target.value)}
                    placeholder={`BANCA: Cebraspe | ANO: 2026 | ORGAO: STJ | TIPO: Múltipla Escolha\nENUNCIADO: A respeito da Receita Orçamentária, assinale a opção correta.\nA) A receita patrimonial é receita corrente.\nB) As receitas de capital não alteram o patrimônio líquido.\nC) O MTO extinguiu as categorias econômicas.\nD) A alienação de bens produz receita corrente.\nE) Nenhuma das respostas anteriores.\nGABARITO: A\nGABARITO_COMENTADO: Conforme Art. 11 da Lei 4.320/64...`}
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-emerald-500/30 text-xs font-mono text-emerald-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={handleParseBulkQuestions}
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs transition-all flex items-center gap-1.5 cursor-pointer shadow-md"
                  >
                    <Sparkles className="w-4 h-4" /> ⚡ Converter & Adicionar Questão de Concurso
                  </button>
                </div>

                {/* Manual Add Single Question */}
                <div className="space-y-3 pt-2 border-t border-slate-800">
                  <span className="text-xs font-bold text-slate-300">Ou Preencher Formulário da Questão:</span>
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-400">Enunciado da Questão de Concurso</label>
                      <textarea
                        rows={2}
                        value={formData.questionStatement}
                        onChange={(e) => setFormData({ ...formData, questionStatement: e.target.value })}
                        placeholder="Ex: (Cebraspe/2026/STJ) A respeito da Receita Pública, assinale a opção correta..."
                        className="w-full px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>

                    {/* Modalidade + Metadados da Questão (Banca, Ano, Órgão) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-400">Modalidade / Tipo</label>
                        <select
                          value={formData.questionType || "multipla_escolha_5"}
                          onChange={(e) => setFormData({ ...formData, questionType: e.target.value, questionCorrectOption: "0" })}
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        >
                          <option value="multipla_escolha_5">Múltipla Escolha (5 A-E)</option>
                          <option value="certo_errado">Certo ou Errado (Cebraspe)</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-400">Banca</label>
                        <input
                          type="text"
                          value={formData.questionBanca}
                          onChange={(e) => setFormData({ ...formData, questionBanca: e.target.value })}
                          placeholder={formData.banca || "Ex: Cebraspe / FGV"}
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-400">Ano</label>
                        <input
                          type="text"
                          value={formData.questionAno}
                          onChange={(e) => setFormData({ ...formData, questionAno: e.target.value })}
                          placeholder="Ex: 2025"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-400">Órgão</label>
                        <input
                          type="text"
                          value={formData.questionOrgao}
                          onChange={(e) => setFormData({ ...formData, questionOrgao: e.target.value })}
                          placeholder="Ex: TCU / STJ / PF"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                      </div>
                    </div>

                    {formData.questionType === "certo_errado" ? (
                      <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs font-semibold text-emerald-300 flex items-center gap-2">
                        <span>🟢 Questão configurada para a modalidade <strong>Certo ou Errado</strong> (Cebraspe / CESPE). As opções serão "Certo" e "Errado".</span>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        <input
                          type="text"
                          value={formData.questionOptionA}
                          onChange={(e) => setFormData({ ...formData, questionOptionA: e.target.value })}
                          placeholder="A) Texto da alternativa A"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                        />
                        <input
                          type="text"
                          value={formData.questionOptionB}
                          onChange={(e) => setFormData({ ...formData, questionOptionB: e.target.value })}
                          placeholder="B) Texto da alternativa B"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                        />
                        <input
                          type="text"
                          value={formData.questionOptionC}
                          onChange={(e) => setFormData({ ...formData, questionOptionC: e.target.value })}
                          placeholder="C) Texto da alternativa C"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                        />
                        <input
                          type="text"
                          value={formData.questionOptionD}
                          onChange={(e) => setFormData({ ...formData, questionOptionD: e.target.value })}
                          placeholder="D) Texto da alternativa D"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                        />
                        <input
                          type="text"
                          value={formData.questionOptionE}
                          onChange={(e) => setFormData({ ...formData, questionOptionE: e.target.value })}
                          placeholder="E) Texto da alternativa E"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white sm:col-span-2 lg:col-span-1"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-400">Gabarito Correto</label>
                        <select
                          value={formData.questionCorrectOption}
                          onChange={(e) => setFormData({ ...formData, questionCorrectOption: e.target.value })}
                          className="w-full px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-emerald-400"
                        >
                          {formData.questionType === "certo_errado" ? (
                            <>
                              <option value="0">🟢 CERTO</option>
                              <option value="1">🔴 ERRADO</option>
                            </>
                          ) : (
                            <>
                              <option value="0">Alternativa A</option>
                              <option value="1">Alternativa B</option>
                              <option value="2">Alternativa C</option>
                              <option value="3">Alternativa D</option>
                              <option value="4">Alternativa E</option>
                            </>
                          )}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-400">Explicação do Gabarito</label>
                        <input
                          type="text"
                          value={formData.questionExplanation}
                          onChange={(e) => setFormData({ ...formData, questionExplanation: e.target.value })}
                          placeholder="Ex: Fundamentação legal Art. 5º..."
                          className="w-full px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleAddSingleQuestion}
                        className={`px-4 py-2 rounded-xl text-white font-bold text-xs transition-all flex items-center gap-1.5 cursor-pointer ${
                          editingQuestionIndex !== null
                            ? "bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-md font-black"
                            : "bg-slate-800 hover:bg-slate-700"
                        }`}
                      >
                        {editingQuestionIndex !== null ? (
                          <>
                            <Pencil className="w-4 h-4 text-slate-950" /> ✏️ Salvar Alterações na Questão
                          </>
                        ) : (
                          <>
                            <Plus className="w-4 h-4 text-emerald-400" /> + Adicionar Questão à Lista
                          </>
                        )}
                      </button>

                      {editingQuestionIndex !== null && (
                        <button
                          type="button"
                          onClick={handleCancelEditQuestion}
                          className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs transition-all cursor-pointer"
                        >
                          Cancelar Edição
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Questions List Preview */}
                {questionsList.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-800">
                    <span className="text-xs font-bold text-emerald-400">Questões de Concursos Cadastradas ({questionsList.length}):</span>
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {questionsList.map((q, i) => (
                        <div
                          key={q.id || i}
                          className={`p-3 rounded-xl bg-slate-950 border transition-all flex items-start justify-between gap-2 text-xs ${
                            editingQuestionIndex === i
                              ? "border-emerald-500 ring-2 ring-emerald-500/50 shadow-lg"
                              : "border-slate-800"
                          }`}
                        >
                          <div className="space-y-1 flex-1 pr-2">
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800">
                              🏛️ {q.banca} / {q.ano} - {q.orgao}
                            </span>
                            <p className="font-bold text-slate-200">{q.statement}</p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleStartEditQuestion(i)}
                              title="Editar esta questão"
                              className="p-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/30 text-emerald-400 font-bold transition-all cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setQuestionsList(questionsList.filter((_, idx) => idx !== i));
                                if (editingQuestionIndex === i) handleCancelEditQuestion();
                              }}
                              title="Excluir esta questão"
                              className="p-1 rounded-lg bg-red-500/10 hover:bg-red-500/30 text-red-400 font-bold transition-all cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: SIMULADO (Item 7: Questões Inéditas - 2 Tipos + Importação) */}
            {studyToolTab === "simulado" && (
              <div className="space-y-5 animate-in fade-in duration-200">
                <div className="flex items-center justify-between text-xs text-blue-400 font-bold border-b border-slate-800 pb-2">
                  <span className="flex items-center gap-1.5"><Target className="w-4 h-4" /> Simulado (Questões Inéditas do Artigo)</span>
                  <span>{simuladosList.length} questão(ões) inédita(s)</span>
                </div>

                {/* Bulk Simulado Import */}
                <div className="p-4 rounded-2xl bg-blue-500/10 border border-blue-500/30 space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-extrabold text-blue-400 flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5" /> Importador Inteligente de Questão Inédita por Texto
                    </label>
                    <p className="text-[11px] text-slate-300">
                      Cole o texto da questão inédita com <strong>ENUNCIADO</strong>, <strong>GABARITO</strong> e opções (<strong>A-D</strong> ou <strong>Certo/Errado</strong>). <span className="text-blue-400 font-bold">(💡 GABARITO_COMENTADO é opcional)</span>:
                    </p>
                  </div>
                  <textarea
                    rows={5}
                    value={bulkSimuladosText}
                    onChange={(e) => setBulkSimuladosText(e.target.value)}
                    placeholder={`TIPO: Múltipla Escolha\nENUNCIADO: Considerando o texto do artigo sobre a Receita Orçamentária, julgue a afirmativa inédita a seguir.\nA) A receita patrimonial é considerada receita corrente.\nB) As receitas tributárias incluem apenas impostos e taxas.\nC) A alienação de bens produz receita corrente.\nD) As operações de crédito são receitas correntes.\nGABARITO: A\nGABARITO_COMENTADO: Conforme demonstrado na seção 2 do artigo, a receita patrimonial deriva do patrimônio.`}
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-blue-500/30 text-xs font-mono text-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={handleParseBulkSimulados}
                    className="px-4 py-2 rounded-xl bg-blue-500 hover:bg-blue-400 text-slate-950 font-black text-xs transition-all flex items-center gap-1.5 cursor-pointer shadow-md"
                  >
                    <Sparkles className="w-4 h-4" /> ⚡ Converter & Adicionar Questão Inédita
                  </button>
                </div>

                {/* Manual Add Simulado */}
                <div className="space-y-3 pt-2 border-t border-slate-800">
                  <span className="text-xs font-bold text-slate-300">Ou Preencher Formulário da Questão Inédita:</span>
                  <div className="space-y-3">
                    <textarea
                      rows={2}
                      value={formData.simuladoStatement}
                      onChange={(e) => setFormData({ ...formData, simuladoStatement: e.target.value })}
                      placeholder="Ex: Julgue o item inédito relativo ao tópico principal do artigo..."
                      className="w-full px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />

                    {/* Modalidade da Questão Inédita (Múltipla Escolha 4 vs Certo ou Errado) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-400">Modalidade / Tipo da Questão Inédita</label>
                        <select
                          value={formData.simuladoType || "multipla_escolha_4"}
                          onChange={(e) => setFormData({ ...formData, simuladoType: e.target.value, simuladoCorrectOption: "0" })}
                          className="w-full px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          <option value="multipla_escolha_4">Múltipla Escolha Inédita (4 Alternativas A-D)</option>
                          <option value="certo_errado">Certo ou Errado (Item Inédito Cebraspe)</option>
                        </select>
                      </div>
                    </div>

                    {formData.simuladoType === "certo_errado" ? (
                      <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 text-xs font-semibold text-blue-300 flex items-center gap-2">
                        <span>🎯 Questão inédita configurada para a modalidade <strong>Certo ou Errado</strong> (2 opções automáticas).</span>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="text"
                          value={formData.simuladoOptionA}
                          onChange={(e) => setFormData({ ...formData, simuladoOptionA: e.target.value })}
                          placeholder="A) Primeira opção inédita"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                        />
                        <input
                          type="text"
                          value={formData.simuladoOptionB}
                          onChange={(e) => setFormData({ ...formData, simuladoOptionB: e.target.value })}
                          placeholder="B) Segunda opção inédita"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                        />
                        <input
                          type="text"
                          value={formData.simuladoOptionC}
                          onChange={(e) => setFormData({ ...formData, simuladoOptionC: e.target.value })}
                          placeholder="C) Terceira opção inédita"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                        />
                        <input
                          type="text"
                          value={formData.simuladoOptionD}
                          onChange={(e) => setFormData({ ...formData, simuladoOptionD: e.target.value })}
                          placeholder="D) Quarta opção inédita"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <select
                        value={formData.simuladoCorrectOption}
                        onChange={(e) => setFormData({ ...formData, simuladoCorrectOption: e.target.value })}
                        className="w-full px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-blue-400"
                      >
                        {formData.simuladoType === "certo_errado" ? (
                          <>
                            <option value="0">🟢 CERTO</option>
                            <option value="1">🔴 ERRADO</option>
                          </>
                        ) : (
                          <>
                            <option value="0">Alternativa A</option>
                            <option value="1">Alternativa B</option>
                            <option value="2">Alternativa C</option>
                            <option value="3">Alternativa D</option>
                          </>
                        )}
                      </select>

                      <input
                        type="text"
                        value={formData.simuladoExplanation}
                        onChange={(e) => setFormData({ ...formData, simuladoExplanation: e.target.value })}
                        placeholder="Comentário didático da questão inédita..."
                        className="w-full px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleAddSingleSimulado}
                        className={`px-4 py-2 rounded-xl text-white font-bold text-xs transition-all flex items-center gap-1.5 cursor-pointer ${
                          editingSimuladoIndex !== null
                            ? "bg-blue-500 hover:bg-blue-400 text-slate-950 shadow-md font-black"
                            : "bg-slate-800 hover:bg-slate-700"
                        }`}
                      >
                        {editingSimuladoIndex !== null ? (
                          <>
                            <Pencil className="w-4 h-4 text-slate-950" /> ✏️ Salvar Alterações na Questão Inédita
                          </>
                        ) : (
                          <>
                            <Plus className="w-4 h-4 text-blue-400" /> + Adicionar Questão Inédita à Lista
                          </>
                        )}
                      </button>

                      {editingSimuladoIndex !== null && (
                        <button
                          type="button"
                          onClick={handleCancelEditSimulado}
                          className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs transition-all cursor-pointer"
                        >
                          Cancelar Edição
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Simulados List Preview */}
                {simuladosList.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-800">
                    <span className="text-xs font-bold text-blue-400">Questões Inéditas Cadastradas ({simuladosList.length}):</span>
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {simuladosList.map((s, i) => (
                        <div
                          key={s.id || i}
                          className={`p-3 rounded-xl bg-slate-950 border transition-all flex items-start justify-between gap-2 text-xs ${
                            editingSimuladoIndex === i
                              ? "border-blue-500 ring-2 ring-blue-500/50 shadow-lg"
                              : "border-slate-800"
                          }`}
                        >
                          <div className="space-y-1 flex-1 pr-2">
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-950 text-blue-300 border border-blue-800">
                              🎯 Questão Inédita {i + 1}
                            </span>
                            <p className="font-bold text-slate-200">{s.statement}</p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleStartEditSimulado(i)}
                              title="Editar esta questão inédita"
                              className="p-1 rounded-lg bg-blue-500/10 hover:bg-blue-500/30 text-blue-400 font-bold transition-all cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSimuladosList(simuladosList.filter((_, idx) => idx !== i));
                                if (editingSimuladoIndex === i) handleCancelEditSimulado();
                              }}
                              title="Excluir esta questão inédita"
                              className="p-1 rounded-lg bg-red-500/10 hover:bg-red-500/30 text-red-400 font-bold transition-all cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: INFOGRÁFICO & CÓDIGO (Item 8: Suporte a múltiplos itens e Código HTML/SVG) */}
            {studyToolTab === "infographic" && (
              <div className="space-y-5 animate-in fade-in duration-200">
                <div className="flex items-center justify-between text-xs text-purple-400 font-bold border-b border-slate-800 pb-2">
                  <span className="flex items-center gap-1.5"><Sparkles className="w-4 h-4 text-purple-400" /> Editor de Infográficos & Código Visual</span>
                  <span>{infographicsList.length} infográfico(s) cadastrado(s)</span>
                </div>

                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-300">Título do Infográfico</label>
                    <input
                      type="text"
                      value={formData.infographicTitle}
                      onChange={(e) => setFormData({ ...formData, infographicTitle: e.target.value })}
                      placeholder="Ex: NBC TSP Capítulo 2 - Objetivos e Usuários"
                      className="w-full px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-300">Resumo / Subtítulo do Infográfico (Opcional)</label>
                    <input
                      type="text"
                      value={formData.infographicSummary}
                      onChange={(e) => setFormData({ ...formData, infographicSummary: e.target.value })}
                      placeholder="Ex: Resumo visual didático sobre Usuários Primários e Accountability..."
                      className="w-full px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                    />
                  </div>

                  {/* HTML Completo do Infográfico */}
                  <div className="p-4 rounded-2xl bg-purple-950/30 border border-purple-500/30 space-y-2">
                    <label className="text-xs font-extrabold text-purple-400 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Código HTML Completo da Página do Infográfico
                    </label>
                    <p className="text-[11px] text-slate-300">
                      Cole aqui o código HTML completo da página do infográfico (incluindo tags <code>&lt;!DOCTYPE html&gt;</code>, <code>&lt;head&gt;</code> e <code>&lt;body&gt;</code>):
                    </p>
                    <textarea
                      rows={10}
                      value={infographicCode}
                      onChange={(e) => setInfographicCode(e.target.value)}
                      placeholder={`<!DOCTYPE html>\n<html lang="pt-BR">\n<head>\n  <meta charset="UTF-8">\n  <script src="https://cdn.tailwindcss.com"></script>\n</head>\n<body>\n  ...\n</body>\n</html>`}
                      className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-purple-500/30 text-xs font-mono text-purple-200 focus:outline-none focus:ring-2 focus:ring-purple-500 leading-relaxed"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAddInfographic}
                      className={`px-4 py-2 rounded-xl text-white font-bold text-xs transition-all flex items-center gap-1.5 cursor-pointer shadow-md ${
                        editingInfographicIndex !== null
                          ? "bg-purple-500 hover:bg-purple-400 text-white font-black"
                          : "bg-purple-600 hover:bg-purple-500"
                      }`}
                    >
                      {editingInfographicIndex !== null ? (
                        <>
                          <Pencil className="w-4 h-4 text-white" /> ✏️ Salvar Alterações no Infográfico
                        </>
                      ) : (
                        <>
                          <Plus className="w-4 h-4 text-purple-300" /> + Adicionar Infográfico / Código à Lista
                        </>
                      )}
                    </button>

                    {editingInfographicIndex !== null && (
                      <button
                        type="button"
                        onClick={handleCancelEditInfographic}
                        className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs transition-all cursor-pointer"
                      >
                        Cancelar Edição
                      </button>
                    )}
                  </div>
                </div>

                {/* Infographics List Preview */}
                {infographicsList.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-800">
                    <span className="text-xs font-bold text-purple-400">Infográficos Cadastrados ({infographicsList.length}):</span>
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {infographicsList.map((info, i) => (
                        <div
                          key={info.id || i}
                          className={`p-3 rounded-xl bg-slate-950 border transition-all flex items-start justify-between gap-2 text-xs ${
                            editingInfographicIndex === i
                              ? "border-purple-500 ring-2 ring-purple-500/50 shadow-lg"
                              : "border-slate-800"
                          }`}
                        >
                          <div className="space-y-1 flex-1 pr-2">
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-purple-950 text-purple-300 border border-purple-800 uppercase">
                              ✨ {info.type?.replace("_", " ")}
                            </span>
                            <p className="font-bold text-slate-200">{info.title}</p>
                            {info.codeContent && (
                              <p className="text-[10px] font-mono text-emerald-400">Código personalizável incluído ({info.codeContent.length} chars)</p>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleStartEditInfographic(i)}
                              title="Editar este infográfico"
                              className="p-1 rounded-lg bg-purple-500/10 hover:bg-purple-500/30 text-purple-400 font-bold transition-all cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setInfographicsList(infographicsList.filter((_, idx) => idx !== i));
                                if (editingInfographicIndex === i) handleCancelEditInfographic();
                              }}
                              title="Excluir este infográfico"
                              className="p-1 rounded-lg bg-red-500/10 hover:bg-red-500/30 text-red-400 font-bold transition-all cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

          </div>

          {statusMessage && (
            <div className={`p-4 rounded-xl text-xs font-bold border ${
              statusMessage.includes("✅") 
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400" 
                : "bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400"
            }`}>
              {statusMessage}
            </div>
          )}

          <SemanticLintBanner
            title={formData.title}
            slug={formData.slug}
            summary={formData.summary}
            contentHtml={formData.content_html}
            featuredImage={formData.featured_image}
            tags={formData.tags}
            studyData={{
              flashcards: flashcardsList,
              questions: questionsList,
              simulados: simuladosList,
              infographics: infographicsList,
            }}
          />

          <div className="pt-4 flex items-center justify-between">
            {editingPostId ? (
              <button
                type="button"
                onClick={handleCancelEdit}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-xs hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors flex items-center gap-1.5"
              >
                <XCircle className="w-4 h-4" /> Cancelar Edição
              </button>
            ) : <div />}

            <button
              type="submit"
              className="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-md transition-all flex items-center gap-2"
            >
              <Save className="w-4 h-4" />
              {editingPostId ? "Salvar Alterações no Artigo" : "Publicar Artigo no Blog"}
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: CATEGORIES & SUBCATEGORIES MANAGEMENT */}
      {activeTab === "categories" && (
        <AdminCategoriesTab
          posts={posts}
          customSubcategories={customSubcategories}
          newSubcategoryName={newSubcategoryName}
          setNewSubcategoryName={setNewSubcategoryName}
          newSubcategoryCategory={newSubcategoryCategory}
          setNewSubcategoryCategory={setNewSubcategoryCategory}
          onAddSubcategory={handleAddSubcategory}
          onDeleteSubcategory={handleDeleteSubcategory}
          onQuickCreatePost={(subName) => {
            setFormData((prev) => ({ ...prev, category_slug: "estude", subcategory: subName }));
            setEditingPostId(null);
            setActiveTab("create");
          }}
        />
      )}

      {/* TAB 4: ESTATÍSTICAS DO BLOG (Métricas Reais do Banco de Dados) */}
      {activeTab === "stats" && <AdminStatsTab posts={posts} />}

      {/* TAB 5: GENERATE / COPY AI SYSTEM PROMPT FOR ARTICLES */}
      {activeTab === "ai_prompt" && (
        <AdminAiPromptTab
          aiPromptTopic={aiPromptTopic}
          setAiPromptTopic={setAiPromptTopic}
          aiPromptBanca={aiPromptBanca}
          setAiPromptBanca={setAiPromptBanca}
          onStatusMessage={setStatusMessage}
        />
      )}

      {/* Article Quick Notes & Adjustments Modal */}
      <ArticleNotesModal
        isOpen={isNotesModalOpen}
        onClose={() => setIsNotesModalOpen(false)}
        post={selectedNotesPost}
        onSaveNotes={handleSaveNotesFromModal}
      />

    </div>
  );
}
