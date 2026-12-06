import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { toast } from "sonner";
import { AlertTriangle, CloudUpload, Clock, Gavel, HardDrive, Save, Search, ShieldAlert, UserCheck, UserX, X } from "lucide-react";
import { api } from "../../utils/AxiosClient";
import { useAuth } from "../../context/AuthContext";
import { useConfirm } from "../../providers/ConfirmProvider";
import useNavbarRefresh from "../../hooks/useNavbarRefresh";
import usePrintable from "../../utils/usePrintable";
import { hasPending, removeByDedupeKey } from "../../utils/offline/outbox";
import { OUTBOX_EVENT } from "../../utils/offline/status";
import PageHeader from "../../components/elements/PageHeader";
import LoadingSkeleton from "../../components/LoadingSkeletoon";
import PrintableTable from "../../components/print/PrintableTable";
import { ActivityBoard, Metric } from "../../components/dashboard/Board";

/** Valeurs saisies par le surveillant (bas du bulletin) */
const FIELDS = [
  { key: "unjustified_absence_hours", label: "Abs. non just.", unit: "h" },
  { key: "justified_absence_hours", label: "Abs. justifiées", unit: "h" },
  { key: "lates", label: "Retards", unit: "fois" },
  { key: "detention_hours", label: "Consignes", unit: "h" },
  { key: "exclusion_days", label: "Exclusion", unit: "jours" },
];

const EMPTY_ROW = { ...Object.fromEntries(FIELDS.map((f) => [f.key, ""])), permanent_exclusion: false };

const rowOf = (discipline) => (discipline
  ? { ...Object.fromEntries(FIELDS.map((f) => [f.key, String(discipline[f.key] ?? 0)])), permanent_exclusion: Boolean(discipline.permanent_exclusion) }
  : { ...EMPTY_ROW });

const baselineOf = (students) => Object.fromEntries(students.map((s) => [s.student_enrollment_id, rowOf(s.discipline)]));

const sameRow = (a, b) => FIELDS.every((f) => String(a?.[f.key] ?? "") === String(b?.[f.key] ?? ""))
  && Boolean(a?.permanent_exclusion) === Boolean(b?.permanent_exclusion);

const toPayload = (id, row) => ({
  student_enrollment_id: Number(id),
  ...Object.fromEntries(FIELDS.map((f) => [f.key, Number(row?.[f.key]) || 0])),
  permanent_exclusion: Boolean(row?.permanent_exclusion),
});

const sanctionsOf = (row, thresholds) => {
  const hours = Number(row?.unjustified_absence_hours) || 0;
  return { warning: hours >= thresholds.warning, blame: hours >= thresholds.blame };
};

// Grille d'une classe enregistrée hors ligne : gardée sur l'appareil jusqu'à l'envoi
const draftKeyOf = (userId, payload) => (userId && payload?.classroom_id
  ? `edunote_discipline_u${userId}_t${payload.term.id}_c${payload.classroom_id}`
  : null);

const readDraft = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return null;
  }
};

const paramsOf = (query) => ({
  ...(query.termId ? { term_id: query.termId } : {}),
  ...(query.search ? { search: query.search } : query.classroomId ? { classroom_id: query.classroomId } : {}),
});

const fullName = (s) => `${s.last_name ?? ""} ${s.first_name ?? ""}`.trim();
const formatDateTime = (value) => (value ? new Date(value).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "");

/**
 * Discipline des élèves par trimestre (bas du bulletin) : absences
 * justifiées ou non, retards, consignes, exclusions. Surveillant, directeur
 * et modérateurs avec le droit « Discipline ».
 *
 * Enregistrer une classe valide tous ses élèves (sans saisie = 0) : sur le
 * bulletin, un élève jamais enregistré garde des cases vides. Avertissement
 * et blâme de conduite se déduisent des absences non justifiées.
 */
export default function Discipline() {
  const { setNavbarActions } = useOutletContext();
  const { user } = useAuth();
  const confirm = useConfirm();
  const { printRef, print } = usePrintable("Discipline des élèves");
  const userId = user?.id;

  const [query, setQuery] = useState({ termId: null, classroomId: null, search: "" });
  const [searchInput, setSearchInput] = useState("");
  // Réponse du serveur et valeurs enregistrées (référence pour repérer les modifications)
  const [state, setState] = useState({ data: null, baseline: {}, pending: false, cachedAt: null, query: null });
  const [values, setValues] = useState({});
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const { data, baseline, pending } = state;

  /** Réponse → grille : réapplique une saisie hors ligne pas encore envoyée */
  const prepare = useCallback(async (response) => {
    const payload = response.data;
    const server = baselineOf(payload.students);
    const key = draftKeyOf(userId, payload);
    let initial = server;
    let isPending = false;

    if (key) {
      isPending = await hasPending(key);
      const draft = isPending ? readDraft(key) : null;
      if (draft) initial = { ...server, ...Object.fromEntries(Object.entries(draft).filter(([id]) => id in server)) };
      if (!isPending) localStorage.removeItem(key);
    }

    return { payload, server, initial, isPending, cachedAt: response.fromCache ? response.cachedAt : null };
  }, [userId]);

  const show = useCallback((next, loadedQuery) => {
    setState({ data: next.payload, baseline: next.server, pending: next.isPending, cachedAt: next.cachedAt, query: loadedQuery });
    setValues(next.initial);
    setError(null);
  }, []);

  useEffect(() => {
    let ignore = false;
    api.get("/discipline", { params: paramsOf(query) })
      .then(prepare)
      .then((next) => {
        if (ignore) return;
        show(next, query);
        // Première ouverture : la première classe qui a des élèves
        if (!query.search && !next.payload.classroom_id) {
          const first = next.payload.classrooms.find((c) => c.students > 0);
          if (first) setQuery((q) => ({ ...q, classroomId: first.id }));
        }
      })
      .catch((e) => { if (!ignore) setError(e.message); });
    return () => { ignore = true; };
  }, [query, prepare, show]);

  // Rechargement sans squelette (actualisation, après enregistrement)
  const reload = useCallback(
    () => api.get("/discipline", { params: paramsOf(query) }).then(prepare).then((next) => show(next, query)),
    [query, prepare, show],
  );

  const dirtyIds = useMemo(
    () => Object.keys(values).filter((id) => !sameRow(values[id], baseline[id])),
    [values, baseline],
  );
  const dirty = dirtyIds.length > 0;
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  });

  const guard = useCallback(
    async () => !dirtyRef.current || confirm("Les modifications non enregistrées seront perdues.", { title: "Modifications non enregistrées" }),
    [confirm],
  );

  useNavbarRefresh(async () => {
    if (!(await guard())) return;
    await reload();
  });

  useEffect(() => {
    setNavbarActions({ onPrint: print });
    return () => setNavbarActions({});
  }, [setNavbarActions, print]);

  // Fermeture de l'onglet avec une saisie non enregistrée
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Saisie hors ligne envoyée par la synchronisation automatique
  const draftKey = draftKeyOf(userId, data);
  useEffect(() => {
    if (!pending || !draftKey) return undefined;
    const onOutboxChange = async () => {
      if (await hasPending(draftKey)) return;
      if (dirtyRef.current) setState((s) => ({ ...s, pending: false }));
      else reload().catch(() => {});
    };
    window.addEventListener(OUTBOX_EVENT, onOutboxChange);
    return () => window.removeEventListener(OUTBOX_EVENT, onOutboxChange);
  }, [pending, draftKey, reload]);

  const changeTerm = async (termId) => {
    if (await guard()) setQuery((q) => ({ ...q, termId }));
  };

  const changeClass = async (classroomId) => {
    if (!(await guard())) return;
    setSearchInput("");
    setQuery((q) => ({ ...q, classroomId, search: "" }));
  };

  const submitSearch = async (event) => {
    event.preventDefault();
    const text = searchInput.trim();
    if (text.length < 2) {
      toast.warning("Saisissez au moins 2 lettres du nom ou du matricule.");
      return;
    }
    if (await guard()) setQuery((q) => ({ ...q, search: text }));
  };

  const clearSearch = async () => {
    if (!(await guard())) return;
    setSearchInput("");
    setQuery((q) => ({ ...q, search: "" }));
  };

  const setField = (id, key, raw) => {
    let value = raw;
    if (key !== "permanent_exclusion") {
      value = String(raw).replace(/\D/g, "").replace(/^0+(?=\d)/, "");
      const max = data?.limits?.[key] ?? 999;
      if (value !== "" && Number(value) > max) value = String(max);
    }
    setValues((prev) => ({ ...prev, [id]: { ...prev[id], [key]: value } }));
  };

  if (error && !data) {
    return (
      <div className="mx-auto max-w-xl space-y-5">
        <PageHeader title="Discipline" subtitle="Absences, retards, consignes et exclusions des élèves." />
        <div className="surface flex items-start gap-3 p-6 text-sm text-base-content/70">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-warning" />
          <p>{error}</p>
        </div>
      </div>
    );
  }

  if (!data) return <LoadingSkeleton />;

  const { thresholds, summary, term, terms, classrooms, students } = data;
  const loadedSearch = state.query?.search ?? "";
  const searchMode = Boolean(loadedSearch);
  const loading = state.query !== query;
  const classroom = classrooms.find((c) => c.id === data.classroom_id);
  const unrecorded = students.filter((s) => !s.discipline).length;
  // Une classe se valide en entier : les élèves sans saisie sont enregistrés à 0
  const canSave = !loading && (dirty || (!searchMode && unrecorded > 0));

  const save = async () => {
    const ids = searchMode ? dirtyIds : students.map((s) => String(s.student_enrollment_id));
    if (ids.length === 0) {
      toast.info("Aucune modification à enregistrer.");
      return;
    }
    const rows = ids.map((id) => toPayload(id, values[id]));
    const dedupeKey = draftKey ?? `edunote_discipline_u${userId}_t${term.id}_e${[...ids].sort().join("-")}`;

    setSaving(true);
    try {
      const response = await api.post("/discipline/save", { term_id: term.id, rows }, {
        // Hors ligne : la grille complète part en file d'attente (renvoi sans effet si déjà enregistrée)
        offlineQueue: {
          label: searchMode ? `Discipline — ${term.name}` : `Discipline ${classroom?.short_name ?? ""} — ${term.name}`,
          dedupeKey,
          meta: { draftKey: dedupeKey },
        },
      });

      if (response.queued) {
        localStorage.setItem(dedupeKey, JSON.stringify(Object.fromEntries(ids.map((id) => [id, values[id]]))));
        setState((s) => ({ ...s, baseline: { ...s.baseline, ...Object.fromEntries(ids.map((id) => [id, values[id]])) }, pending: true }));
        toast.info("Hors ligne : discipline enregistrée sur cet appareil. Elle sera envoyée automatiquement au retour du réseau.");
        return;
      }

      localStorage.removeItem(dedupeKey);
      await removeByDedupeKey(dedupeKey);
      toast.success(response.data?.message || "Discipline enregistrée.");
      await reload();
    } catch (e) {
      toast.error(e.message || "Échec de l'enregistrement.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <PrintableTable
        ref={printRef}
        title={`Discipline — ${searchMode ? `recherche « ${loadedSearch} »` : classroom?.name ?? ""} — ${term.name}`}
        meta={[
          { label: "Établissement", value: data.school.name },
          { label: "Année", value: data.year },
          { label: "Élèves", value: students.length },
        ]}
        columns={[
          { key: "name", label: "Élève" },
          ...(searchMode ? [{ key: "classroom", label: "Classe" }] : []),
          ...FIELDS.map((f) => ({ key: f.key, label: `${f.label} (${f.unit})` })),
          { key: "permanent", label: "Excl. définitive" },
          { key: "conduct", label: "Conduite" },
        ]}
        rows={students.map((s) => {
          const row = values[s.student_enrollment_id] ?? EMPTY_ROW;
          const sanctions = sanctionsOf(row, thresholds);
          return {
            id: s.student_enrollment_id,
            name: fullName(s),
            classroom: s.classroom,
            ...Object.fromEntries(FIELDS.map((f) => [f.key, row[f.key] === "" ? "" : row[f.key]])),
            permanent: row.permanent_exclusion ? "Oui" : "",
            conduct: [sanctions.warning && "Avertissement", sanctions.blame && "Blâme"].filter(Boolean).join(" + "),
          };
        })}
      />

      <PageHeader
        kicker={data.school.name}
        title="Discipline"
        subtitle={`Absences, retards, consignes et exclusions de chaque élève, par trimestre. L'avertissement (dès ${thresholds.warning} h d'absences non justifiées) et le blâme (dès ${thresholds.blame} h) se cochent seuls sur le bulletin.`}
      />

      <ActivityBoard
        title={`Bilan de l'établissement — ${term.name}`}
        subtitle={`Année ${data.year}`}
        columns="grid-cols-2 sm:grid-cols-3 lg:grid-cols-5"
      >
        <Metric icon={UserCheck} label="Élèves saisis" value={summary.recorded} hint={`sur ${summary.students} élève(s)`} />
        <Metric icon={Clock} label="Abs. non justifiées" value={summary.unjustified_hours} format={(n) => `${n} h`}
          hint={`${summary.justified_hours} h justifiées`} />
        <Metric icon={ShieldAlert} label="Avertissements" value={summary.warnings} tone={summary.warnings ? "attention" : "default"}
          hint={`dès ${thresholds.warning} h non justifiées`} />
        <Metric icon={Gavel} label="Blâmes" value={summary.blames} tone={summary.blames ? "attention" : "default"}
          hint={`dès ${thresholds.blame} h non justifiées`} />
        <Metric icon={UserX} label="Exclusions" value={summary.excluded} hint={`${summary.lates} retard(s) au total`} />
      </ActivityBoard>

      <section className="surface grid grid-cols-1 gap-4 p-5 md:grid-cols-[minmax(0,12rem)_minmax(0,16rem)_minmax(0,1fr)] md:items-end">
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-base-content/60">Trimestre</span>
          <select value={term.id} onChange={(e) => changeTerm(Number(e.target.value))} className="ui-field w-full">
            {terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-base-content/60">Classe</span>
          <select value={searchMode ? "" : data.classroom_id ?? ""} onChange={(e) => changeClass(Number(e.target.value))} className="ui-field w-full">
            {(searchMode || !data.classroom_id) && <option value="" disabled>Choisir une classe</option>}
            {classrooms.map((c) => (
              <option key={c.id} value={c.id}>
                {c.short_name} — {c.students} élève(s){c.students > 0 ? `, ${c.recorded} saisi(s)` : ""}
              </option>
            ))}
          </select>
        </label>
        <form onSubmit={submitSearch} className="block space-y-1.5">
          <span className="text-xs font-medium text-base-content/60">Rechercher un élève dans toute l'école</span>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search size={15} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-base-content/40" />
              <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Nom, prénom ou matricule"
                className="ui-field w-full pl-10" />
            </div>
            <button type="submit" className="ui-btn ui-btn-soft shrink-0">Chercher</button>
          </div>
        </form>
      </section>

      {(pending || state.cachedAt) && (
        <div className="flex flex-col gap-2">
          {pending && (
            <p className="flex items-start gap-2.5 rounded-2xl bg-info/15 p-4 text-sm text-white ring-1 ring-info/30">
              <CloudUpload size={17} className="mt-0.5 shrink-0" />
              Saisie enregistrée sur cet appareil : elle sera envoyée automatiquement au retour du réseau.
            </p>
          )}
          {state.cachedAt && (
            <p className="flex items-start gap-2.5 rounded-2xl bg-white/8 p-4 text-sm text-white/80 ring-1 ring-white/12">
              <HardDrive size={17} className="mt-0.5 shrink-0" />
              Hors ligne : données consultées le {formatDateTime(state.cachedAt)}.
            </p>
          )}
        </div>
      )}

      <section className={`surface overflow-hidden transition-opacity duration-150 ${loading ? "opacity-60" : ""}`}>
        <header className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-3">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold tracking-tight text-base-content">
              {searchMode ? `Recherche « ${loadedSearch} »` : classroom ? classroom.name : "Aucune classe choisie"}
            </h2>
            <p className="mt-0.5 text-xs text-base-content/55">
              {searchMode
                ? `${students.length} élève(s) trouvé(s) — seules les lignes modifiées seront enregistrées`
                : `${students.length} élève(s) · ${students.length - unrecorded} saisi(s) pour ce trimestre`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {searchMode && (
              <button type="button" onClick={clearSearch} className="ui-btn ui-btn-ghost ui-btn-sm">
                <X size={14} /> Revenir à la classe
              </button>
            )}
            <button type="button" onClick={save} disabled={!canSave || saving} className="ui-btn ui-btn-primary ui-btn-sm">
              <Save size={14} /> {saving ? "Enregistrement..." : searchMode ? "Enregistrer" : "Enregistrer la classe"}
            </button>
          </div>
        </header>

        {students.length === 0 ? (
          <p className="px-5 pb-8 pt-4 text-center text-sm text-base-content/60">
            {searchMode
              ? "Aucun élève ne correspond à cette recherche."
              : classroom ? "Aucun élève inscrit dans cette classe cette année." : "Choisissez une classe pour saisir la discipline de ses élèves."}
          </p>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <table className="ui-table min-w-[920px]">
              <thead>
                <tr>
                  <th className="sticky left-0 z-[2]">Élève</th>
                  {FIELDS.map((f) => (
                    <th key={f.key} className="text-center">{f.label}<span className="block font-normal normal-case tracking-normal">({f.unit})</span></th>
                  ))}
                  <th className="text-center">Excl.<span className="block font-normal normal-case tracking-normal">définitive</span></th>
                  <th>Conduite</th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => {
                  const id = s.student_enrollment_id;
                  const row = values[id] ?? EMPTY_ROW;
                  const changed = !sameRow(row, baseline[id]);
                  const sanctions = sanctionsOf(row, thresholds);
                  return (
                    <tr key={id} className={changed ? "bg-primary/5" : ""}>
                      <td className={`sticky left-0 z-[1] max-w-56 ${changed ? "bg-[color-mix(in_oklab,var(--color-primary)_5%,var(--color-base-100))]" : "bg-base-100"}`}>
                        <p className="truncate font-medium text-base-content">{fullName(s)}</p>
                        <p className="truncate text-xs text-base-content/50">
                          {[searchMode && s.classroom, s.matricule].filter(Boolean).join(" · ")}
                          {!s.discipline && !changed && <span className="ml-1.5 ui-chip bg-base-300 text-base-content/60">Non saisi</span>}
                          {s.discipline && s.updated_by && !changed && (
                            <span className="ml-1.5" title={formatDateTime(s.updated_at)}>par {s.updated_by}</span>
                          )}
                        </p>
                      </td>
                      {FIELDS.map((f) => (
                        <td key={f.key} className="text-center">
                          <input
                            value={row[f.key]}
                            onChange={(e) => setField(id, f.key, e.target.value)}
                            onFocus={(e) => e.target.select()}
                            inputMode="numeric"
                            placeholder="0"
                            aria-label={`${f.label} (${f.unit}) — ${fullName(s)}`}
                            className="ui-field mx-auto w-16 px-2 py-1.5 text-center tabular-nums"
                          />
                        </td>
                      ))}
                      <td className="text-center">
                        <input type="checkbox" className="checkbox checkbox-error checkbox-sm"
                          checked={Boolean(row.permanent_exclusion)}
                          onChange={(e) => setField(id, "permanent_exclusion", e.target.checked)}
                          aria-label={`Exclusion définitive — ${fullName(s)}`} />
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-1">
                          {sanctions.warning && <span className="ui-chip bg-warning/15 text-warning">Avertissement</span>}
                          {sanctions.blame && <span className="ui-chip bg-error/10 text-error">Blâme</span>}
                          {!sanctions.warning && <span className="text-xs text-base-content/40">—</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {students.length > 0 && (
          <footer className="flex flex-col gap-3 border-t border-base-300/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-base-content/60">
              {dirty
                ? `${dirtyIds.length} élève(s) modifié(s), non enregistré(s).`
                : searchMode ? "Aucune modification." : unrecorded > 0
                  ? `Les ${unrecorded} élève(s) non saisi(s) seront enregistrés à 0 : leur bulletin affichera alors la discipline.`
                  : "Toute la classe est enregistrée pour ce trimestre."}
            </p>
            <button type="button" onClick={save} disabled={!canSave || saving} className="ui-btn ui-btn-primary ui-btn-sm self-start sm:self-auto">
              <Save size={14} /> {saving ? "Enregistrement..." : "Enregistrer"}
            </button>
          </footer>
        )}
      </section>
    </div>
  );
}
