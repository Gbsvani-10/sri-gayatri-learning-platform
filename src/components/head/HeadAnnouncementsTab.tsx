import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Mail,
  RefreshCw,
  RotateCcw,
  Send,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  ANNOUNCEMENT_TYPE_OPTIONS,
  EDUCATION_LEVEL_ORDER,
  LEVEL_LABELS,
  REOPENING_ANNOUNCEMENT_TEMPLATE,
} from '../../lib/constants';
import type {
  AnnouncementDeliveryRecord,
  AnnouncementRecord,
  AnnouncementTargetMode,
  AnnouncementType,
  EducationLevel,
  EligibleRecipientPreview,
  EmailConfigStatus,
  EnquiryRecord,
} from '../../lib/types';

interface Props {
  enquiries: EnquiryRecord[];
  onToast: (msg: string) => void;
  prefillTrigger?: number;
}

const DEFAULT_PUBLIC_APP_URL = 'https://srigayatrilearning.ai.studio';

function statusBadgeClass(status: string): string {
  if (status === 'delivered' || status === 'completed') {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
  if (status === 'accepted' || status === 'sending' || status === 'in_flight' || status === 'recovering') {
    return 'bg-blue-50 text-blue-800 border-blue-200';
  }
  if (status === 'unknown_outcome') {
    return 'bg-orange-50 text-orange-900 border-orange-300';
  }
  if (status === 'failed' || status === 'bounced' || status === 'complained' || status === 'completed_with_errors') {
    return 'bg-red-50 text-red-800 border-red-200';
  }
  if (status === 'cancelled') {
    return 'bg-slate-100 text-slate-600 border-slate-200';
  }
  return 'bg-amber-50 text-amber-800 border-amber-200';
}

function typeLabel(type: string): string {
  return ANNOUNCEMENT_TYPE_OPTIONS.find((o) => o.value === type)?.label || type;
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function HeadAnnouncementsTab({ enquiries, onToast, prefillTrigger = 0 }: Props) {
  const { user } = useAuth();

  const [configStatus, setConfigStatus] = useState<EmailConfigStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [announcements, setAnnouncements] = useState<AnnouncementRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [backendError, setBackendError] = useState('');

  // Composer state
  const [annType, setAnnType] = useState<AnnouncementType>('admissions_reopening');
  const [title, setTitle] = useState(REOPENING_ANNOUNCEMENT_TEMPLATE.subject);
  const [body, setBody] = useState(REOPENING_ANNOUNCEMENT_TEMPLATE.body);
  const [applicationUrl, setApplicationUrl] = useState(`${DEFAULT_PUBLIC_APP_URL}/apply`);
  const [targetMode, setTargetMode] = useState<AnnouncementTargetMode>('all');
  const [targetLevels, setTargetLevels] = useState<EducationLevel[]>([]);
  const [selectedEnquiryIds, setSelectedEnquiryIds] = useState<string[]>([]);
  const [notifyInApp, setNotifyInApp] = useState(true);

  const [preview, setPreview] = useState<EligibleRecipientPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [loadingMorePreview, setLoadingMorePreview] = useState(false);
  const [showEmailPreview, setShowEmailPreview] = useState(true);

  const [savingDraft, setSavingDraft] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [recoveringId, setRecoveringId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [sendSummary, setSendSummary] = useState<{
    title: string;
    eligibleCount: number;
    processedCount?: number;
    acceptedCount: number;
    deliveredCount: number;
    failedCount: number;
    unknownOutcomeCount?: number;
    inAppCreatedCount: number;
    alreadySent?: boolean;
  } | null>(null);

  // Explicit confirmation modal
  const [confirmModal, setConfirmModal] = useState<{
    announcementId: string;
    type: AnnouncementType;
    title: string;
    applicationUrl: string;
    eligibleCount: number;
    notifyInApp: boolean;
  } | null>(null);

  // Delivery detail view
  const [activeDeliveryAnn, setActiveDeliveryAnn] = useState<AnnouncementRecord | null>(null);
  const [deliveries, setDeliveries] = useState<AnnouncementDeliveryRecord[]>([]);
  const [deliveriesNextCursor, setDeliveriesNextCursor] = useState<string | null>(null);
  const [deliveriesLoading, setDeliveriesLoading] = useState(false);
  const [loadingMoreDeliveries, setLoadingMoreDeliveries] = useState(false);
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState<string>('all');

  const eligibleLocalEnquiries = useMemo(
    () =>
      enquiries.filter(
        (e) =>
          Boolean(e.email && e.email.trim().length > 0) &&
          e.emailConsent === true &&
          e.emailUnsubscribed !== true &&
          e.emailSuppressed !== true,
      ),
    [enquiries],
  );

  const localEstimateCount = useMemo(() => {
    if (targetMode === 'education_level') {
      const set = new Set(targetLevels);
      return eligibleLocalEnquiries.filter((e) => set.has(e.educationLevel)).length;
    }
    if (targetMode === 'selected') {
      const set = new Set(selectedEnquiryIds);
      return eligibleLocalEnquiries.filter((e) => set.has(e.id)).length;
    }
    return eligibleLocalEnquiries.length;
  }, [eligibleLocalEnquiries, selectedEnquiryIds, targetLevels, targetMode]);

  const authFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      if (!user) throw new Error('Please sign in again.');
      const token = await user.getIdToken();
      return fetch(url, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(init?.headers || {}),
        },
      });
    },
    [user],
  );

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setBackendError('');
    setStatusError('');
    try {
      const [statusResp, listResp] = await Promise.all([
        authFetch('/api/announcements/status'),
        authFetch('/api/announcements'),
      ]);

      if (statusResp.ok) {
        const sData = (await statusResp.json()) as EmailConfigStatus;
        setConfigStatus(sData);
        if (sData.publicAppUrl) {
          setApplicationUrl((prev) =>
            prev === `${DEFAULT_PUBLIC_APP_URL}/apply` ? `${sData.publicAppUrl}/apply` : prev,
          );
        }
      } else {
        const errJson = (await statusResp.json().catch(() => ({}))) as { error?: string };
        setConfigStatus(null);
        setStatusError(
          errJson.error || `Unable to verify email provider status (HTTP ${statusResp.status}).`,
        );
      }

      if (listResp.ok) {
        const lData = (await listResp.json()) as { announcements?: AnnouncementRecord[] };
        setAnnouncements(lData.announcements || []);
      } else {
        const errJson = (await listResp.json().catch(() => ({}))) as { error?: string };
        setBackendError(errJson.error || 'Announcement history is currently unavailable.');
        setAnnouncements([]);
      }
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : 'Unable to reach announcement service.');
    } finally {
      setLoading(false);
    }
  }, [authFetch, user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Apply reopening template when launched from Admission Controls reminder
  useEffect(() => {
    if (prefillTrigger > 0) {
      setAnnType(REOPENING_ANNOUNCEMENT_TEMPLATE.type);
      setTitle(REOPENING_ANNOUNCEMENT_TEMPLATE.subject);
      setBody(REOPENING_ANNOUNCEMENT_TEMPLATE.body);
      setTargetMode('all');
      setTargetLevels([]);
      setSelectedEnquiryIds([]);
      setShowEmailPreview(true);
    }
  }, [prefillTrigger]);

  const refreshEligiblePreview = useCallback(async () => {
    if (!user || configStatus?.durableStoreAvailable === false || configStatus?.suppressionSaltConfigured === false) {
      setPreview(null);
      return;
    }
    setPreviewLoading(true);
    try {
      const resp = await authFetch('/api/announcements/eligible-preview', {
        method: 'POST',
        body: JSON.stringify({ targetMode, targetLevels, selectedEnquiryIds }),
      });
      if (resp.ok) {
        setPreview((await resp.json()) as EligibleRecipientPreview);
      } else {
        setPreview(null);
      }
    } catch {
      setPreview(null);
    } finally {
      setPreviewLoading(false);
    }
  }, [
    authFetch,
    configStatus?.durableStoreAvailable,
    configStatus?.suppressionSaltConfigured,
    selectedEnquiryIds,
    targetLevels,
    targetMode,
    user,
  ]);

  const loadMorePreviewRecipients = async () => {
    if (!preview?.nextCursor || loadingMorePreview) return;
    setLoadingMorePreview(true);
    try {
      const resp = await authFetch('/api/announcements/eligible-preview', {
        method: 'POST',
        body: JSON.stringify({
          targetMode,
          targetLevels,
          selectedEnquiryIds,
          cursor: preview.nextCursor,
        }),
      });
      if (!resp.ok) {
        onToast('Unable to load additional preview recipients.');
        return;
      }
      const nextPage = (await resp.json()) as EligibleRecipientPreview;
      setPreview((prev) => {
        if (!prev) return nextPage;
        const existing = new Set(prev.recipients.map((r) => r.id));
        const merged = [...prev.recipients];
        for (const item of nextPage.recipients) {
          if (!existing.has(item.id)) merged.push(item);
        }
        return {
          ...nextPage,
          recipients: merged,
        };
      });
    } catch {
      onToast('Unable to load additional preview recipients.');
    } finally {
      setLoadingMorePreview(false);
    }
  };

  useEffect(() => {
    if (configStatus?.durableStoreAvailable && configStatus?.suppressionSaltConfigured !== false) {
      void refreshEligiblePreview();
    }
  }, [configStatus?.durableStoreAvailable, configStatus?.suppressionSaltConfigured, refreshEligiblePreview]);

  const applyReopeningTemplate = () => {
    setAnnType(REOPENING_ANNOUNCEMENT_TEMPLATE.type);
    setTitle(REOPENING_ANNOUNCEMENT_TEMPLATE.subject);
    setBody(REOPENING_ANNOUNCEMENT_TEMPLATE.body);
    onToast('Official reopening template loaded. You can edit any details before sending.');
  };

  const toggleLevel = (lvl: EducationLevel) => {
    setTargetLevels((prev) => (prev.includes(lvl) ? prev.filter((item) => item !== lvl) : [...prev, lvl]));
  };

  const toggleEnquiryId = (id: string) => {
    setSelectedEnquiryIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const createDraft = async (openConfirmAfter: boolean) => {
    if (title.trim().length < 5) {
      onToast('Please enter a subject line of at least 5 characters.');
      return;
    }
    if (body.trim().length < 20) {
      onToast('Please write an announcement message of at least 20 characters.');
      return;
    }
    if (targetMode === 'education_level' && targetLevels.length === 0) {
      onToast('Select at least one education level or switch to all eligible families.');
      return;
    }
    if (targetMode === 'selected' && selectedEnquiryIds.length === 0) {
      onToast('Select at least one interested family or switch target audience.');
      return;
    }

    setSavingDraft(true);
    try {
      const resp = await authFetch('/api/announcements', {
        method: 'POST',
        body: JSON.stringify({
          type: annType,
          title: title.trim(),
          body: body.trim(),
          applicationUrl: applicationUrl.trim(),
          targetMode,
          targetLevels,
          selectedEnquiryIds,
          notifyInApp,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        id?: string;
        eligibleCount?: number;
        error?: string;
      };
      if (!resp.ok || !data.id) {
        onToast(data.error || 'Could not save announcement draft.');
        return;
      }

      await loadData();
      if (openConfirmAfter) {
        setConfirmModal({
          announcementId: data.id,
          type: annType,
          title: title.trim(),
          applicationUrl: applicationUrl.trim() || `${configStatus?.publicAppUrl || DEFAULT_PUBLIC_APP_URL}/apply`,
          eligibleCount: Number(data.eligibleCount ?? 0),
          notifyInApp,
        });
      } else {
        onToast(`Draft saved (${data.eligibleCount ?? 0} eligible email recipient(s)).`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to save announcement draft.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleConfirmSend = async () => {
    if (!confirmModal) return;
    const target = confirmModal;
    setConfirmModal(null);
    setSendingId(target.announcementId);
    setSendSummary(null);
    try {
      const resp = await authFetch(`/api/announcements/${encodeURIComponent(target.announcementId)}/send`, {
        method: 'POST',
        body: JSON.stringify({ confirmed: true }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        alreadySent?: boolean;
        error?: string;
        counters?: {
          eligibleCount: number;
          acceptedCount: number;
          deliveredCount: number;
          failedCount: number;
          unknownOutcomeCount?: number;
          inAppCreatedCount: number;
        };
      };
      if (!resp.ok) {
        onToast(data.error || 'Unable to send announcement emails.');
        return;
      }
      if (data.counters) {
        setSendSummary({
          title: target.title,
          ...data.counters,
          alreadySent: data.alreadySent,
        });
      }
      onToast(
        data.alreadySent
          ? 'This announcement was already dispatched earlier (duplicate send blocked).'
          : 'Announcement dispatch finished. Emails marked accepted await webhook delivery confirmation.',
      );
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to dispatch announcement.');
    } finally {
      setSendingId(null);
    }
  };

  const handleRetryFailed = async (ann: AnnouncementRecord) => {
    setRetryingId(ann.id);
    try {
      const resp = await authFetch(`/api/announcements/${encodeURIComponent(ann.id)}/retry`, {
        method: 'POST',
      });
      const data = (await resp.json().catch(() => ({}))) as {
        retried?: number;
        accepted?: number;
        failed?: number;
        skipped?: number;
        error?: string;
      };
      if (!resp.ok) {
        onToast(data.error || 'Retry failed.');
        return;
      }
      onToast(
        `Retried ${data.retried ?? 0}: ${data.accepted ?? 0} accepted, ${data.failed ?? 0} failed, ${data.skipped ?? 0} skipped.`,
      );
      await loadData();
      if (activeDeliveryAnn?.id === ann.id) {
        await openDeliveries(ann);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to retry failed emails.');
    } finally {
      setRetryingId(null);
    }
  };

  const handleRecoverStaleSend = async (ann: AnnouncementRecord) => {
    setRecoveringId(ann.id);
    try {
      const resp = await authFetch(`/api/announcements/${encodeURIComponent(ann.id)}/recover`, {
        method: 'POST',
      });
      const data = (await resp.json().catch(() => ({}))) as {
        recovered?: boolean;
        markedUnknownOutcome?: number;
        markedRetryablePending?: number;
        error?: string;
      };
      if (!resp.ok) {
        onToast(data.error || 'Could not recover stale send lock.');
        return;
      }
      onToast(
        `Recovered send: ${data.markedUnknownOutcome ?? 0} in-flight marked unknown outcome (not auto-resent), ${data.markedRetryablePending ?? 0} pending marked retryable.`,
      );
      await loadData();
      if (activeDeliveryAnn?.id === ann.id) {
        await openDeliveries(ann);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to recover stale send.');
    } finally {
      setRecoveringId(null);
    }
  };

  const handleCancelDraft = async (ann: AnnouncementRecord) => {
    setCancellingId(ann.id);
    try {
      const resp = await authFetch(`/api/announcements/${encodeURIComponent(ann.id)}/cancel`, {
        method: 'POST',
      });
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) {
        onToast(data.error || 'Could not cancel draft.');
        return;
      }
      onToast('Announcement draft cancelled.');
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to cancel draft.');
    } finally {
      setCancellingId(null);
    }
  };

  const openDeliveries = async (ann: AnnouncementRecord) => {
    setActiveDeliveryAnn(ann);
    setDeliveries([]);
    setDeliveriesNextCursor(null);
    setDeliveryStatusFilter('all');
    setDeliveriesLoading(true);
    try {
      const resp = await authFetch(`/api/announcements/${encodeURIComponent(ann.id)}/deliveries?limit=100`);
      const data = (await resp.json().catch(() => ({}))) as {
        deliveries?: AnnouncementDeliveryRecord[];
        nextCursor?: string | null;
        error?: string;
      };
      if (!resp.ok) {
        onToast(data.error || 'Unable to load delivery details.');
        return;
      }
      setDeliveries(data.deliveries || []);
      setDeliveriesNextCursor(data.nextCursor ?? null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load delivery details.');
    } finally {
      setDeliveriesLoading(false);
    }
  };

  const loadMoreDeliveries = async () => {
    if (!activeDeliveryAnn || !deliveriesNextCursor || loadingMoreDeliveries) return;
    setLoadingMoreDeliveries(true);
    try {
      const resp = await authFetch(
        `/api/announcements/${encodeURIComponent(activeDeliveryAnn.id)}/deliveries?limit=100&cursor=${encodeURIComponent(deliveriesNextCursor)}`,
      );
      const data = (await resp.json().catch(() => ({}))) as {
        deliveries?: AnnouncementDeliveryRecord[];
        nextCursor?: string | null;
        error?: string;
      };
      if (!resp.ok) {
        onToast(data.error || 'Unable to load more deliveries.');
        return;
      }
      setDeliveries((prev) => {
        const seen = new Set(prev.map((d) => d.id));
        const merged = [...prev];
        for (const item of data.deliveries || []) {
          if (!seen.has(item.id)) merged.push(item);
        }
        return merged;
      });
      setDeliveriesNextCursor(data.nextCursor ?? null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load more deliveries.');
    } finally {
      setLoadingMoreDeliveries(false);
    }
  };

  const previewResolvedBody = useMemo(() => {
    const safeLink = applicationUrl.trim() || `${configStatus?.publicAppUrl || DEFAULT_PUBLIC_APP_URL}/apply`;
    return body.replace(/\r\n/g, '\n').replace(/\[Application Link\]/g, safeLink).trim();
  }, [applicationUrl, body, configStatus?.publicAppUrl]);

  const deliveryStatusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: deliveries.length };
    for (const d of deliveries) {
      counts[d.status] = (counts[d.status] || 0) + 1;
    }
    return counts;
  }, [deliveries]);

  const filteredDeliveries = useMemo(() => {
    if (deliveryStatusFilter === 'all') return deliveries;
    return deliveries.filter((d) => d.status === deliveryStatusFilter);
  }, [deliveries, deliveryStatusFilter]);

  const effectiveEligibleCount = preview ? preview.eligibleCount : localEstimateCount;
  const sendingReady = Boolean(
    configStatus?.durableStoreAvailable &&
      configStatus?.configured &&
      configStatus?.webhookConfigured &&
      configStatus?.unsubscribeConfigured !== false &&
      configStatus?.suppressionSaltConfigured !== false,
  );

  return (
    <div className="space-y-6">
      {/* Backend & Email Provider Configuration Status */}
      {statusError && (
        <div
          role="alert"
          className="bg-red-50 border border-red-300 rounded-xl p-4 flex flex-wrap items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-xs text-red-950">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold text-sm">Email Provider Status Unavailable</p>
              <p className="text-red-900">{statusError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-red-300 text-red-900 rounded-lg hover:bg-red-100 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      )}

      {configStatus && !sendingReady && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-5 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-950 space-y-1.5">
            <p className="font-semibold text-sm">Email Notification Setup Required Before Sending</p>
            <p className="text-amber-900">
              Bulk announcements will never simulate or fake sends. Complete backend configuration below before dispatching real emails:
            </p>
            <ul className="list-disc list-inside space-y-0.5 text-amber-900">
              {!configStatus.durableStoreAvailable && (
                <li>Server-side Firestore Admin storage is unavailable in this environment (drafting and sending fail closed).</li>
              )}
              {configStatus.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {configStatus && sendingReady && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              Email provider <strong>{configStatus.provider.toUpperCase()}</strong> configured with webhook verification enabled
              (batch {configStatus.batchSize}, rate limit {configStatus.rateLimitPerSec}/sec).
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 hover:underline cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      )}

      {sendSummary && (
        <div className="bg-white border border-blue-200 rounded-xl p-5 flex items-start justify-between gap-4">
          <div className="space-y-1 text-sm">
            <p className="font-semibold text-[#0B1F3A]">
              {sendSummary.alreadySent ? 'Duplicate Send Blocked' : 'Dispatch Summary'}: {sendSummary.title}
            </p>
            <p className="text-xs text-slate-600">
              Eligible: <strong>{sendSummary.eligibleCount}</strong> · Accepted by provider:{' '}
              <strong>{sendSummary.acceptedCount}</strong> · Delivered (webhook-confirmed):{' '}
              <strong>{sendSummary.deliveredCount}</strong> · Failed: <strong>{sendSummary.failedCount}</strong>
              {(sendSummary.unknownOutcomeCount ?? 0) > 0 && (
                <>
                  {' '}· <span className="text-orange-800">Unknown outcome: <strong>{sendSummary.unknownOutcomeCount}</strong></span>
                </>
              )}{' '}· In-app notifications created: <strong>{sendSummary.inAppCreatedCount}</strong>
            </p>
            <p className="text-[11px] text-slate-500">
              Provider acceptance means the message was queued. Status changes to Delivered only when the verified provider webhook confirms delivery.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSendSummary(null)}
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
            aria-label="Dismiss dispatch summary"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Composer + Safe React Email Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Create Official Announcement</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Only families with explicit email consent, valid addresses, and no unsubscribe/suppression flags can receive emails.
              </p>
            </div>
            <button
              type="button"
              onClick={applyReopeningTemplate}
              className="px-3 py-1.5 text-xs font-medium bg-[#F8F0DC] text-[#0B1F3A] border border-[#C8A24A]/60 rounded-lg hover:bg-[#F3E5BE] cursor-pointer"
            >
              Use Reopening Template
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="ann-type">
                Announcement Type
              </label>
              <select
                id="ann-type"
                value={annType}
                onChange={(e) => setAnnType(e.target.value as AnnouncementType)}
                className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white focus:border-[#1D4ED8] focus:outline-none"
              >
                {ANNOUNCEMENT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="ann-url">
                Official Application Link
              </label>
              <input
                id="ann-url"
                type="url"
                value={applicationUrl}
                onChange={(e) => setApplicationUrl(e.target.value)}
                className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 focus:border-[#1D4ED8] focus:outline-none"
                placeholder="https://srigayatrilearning.ai.studio/apply"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="ann-title">
              Email Subject / Title
            </label>
            <input
              id="ann-title"
              type="text"
              maxLength={180}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 focus:border-[#1D4ED8] focus:outline-none"
              placeholder="Official Announcement: Admissions Reopening – Sri Gayatri Tuition Center"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="ann-body">
              Message Content <span className="text-slate-400 font-normal">(use [Application Link] to insert the URL above)</span>
            </label>
            <textarea
              id="ann-body"
              rows={9}
              maxLength={6000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 focus:border-[#1D4ED8] focus:outline-none leading-relaxed"
            />
          </div>

          {/* Recipient Targeting */}
          <div className="border-t border-slate-200 pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#0B1F3A]">Recipient Selection</p>
              <span className="text-xs font-mono text-[#0B1F3A] bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-md">
                {previewLoading
                  ? 'Calculating...'
                  : `${effectiveEligibleCount} eligible recipient${effectiveEligibleCount === 1 ? '' : 's'}${preview ? ' (server-verified)' : ' (local estimate)'}`}
              </span>
            </div>

            <div className="flex flex-wrap gap-3 text-xs">
              {(
                [
                  { value: 'all', label: 'All eligible interested families' },
                  { value: 'education_level', label: 'Specific education level(s)' },
                  { value: 'selected', label: 'Selected families' },
                ] as const
              ).map((opt) => (
                <label
                  key={opt.value}
                  className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer ${
                    targetMode === opt.value
                      ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="target-mode"
                    checked={targetMode === opt.value}
                    onChange={() => setTargetMode(opt.value)}
                    className="sr-only"
                  />
                  {opt.label}
                </label>
              ))}
            </div>

            {targetMode === 'education_level' && (
              <div className="flex flex-wrap gap-2 pt-1">
                {EDUCATION_LEVEL_ORDER.map((lvl) => (
                  <label
                    key={lvl}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs cursor-pointer ${
                      targetLevels.includes(lvl)
                        ? 'bg-[#F8F0DC] border-[#C8A24A] text-[#0B1F3A] font-medium'
                        : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={targetLevels.includes(lvl)}
                      onChange={() => toggleLevel(lvl)}
                      className="rounded border-slate-300"
                    />
                    {LEVEL_LABELS[lvl]}
                  </label>
                ))}
              </div>
            )}

            {targetMode === 'selected' && (
              <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                {eligibleLocalEnquiries.length === 0 ? (
                  <p className="p-3 text-xs text-slate-500">
                    No enquiries currently have valid email addresses with active email consent.
                  </p>
                ) : (
                  eligibleLocalEnquiries.map((e) => (
                    <label
                      key={e.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedEnquiryIds.includes(e.id)}
                          onChange={() => toggleEnquiryId(e.id)}
                        />
                        <span className="font-medium text-[#0B1F3A]">{e.fullName}</span>
                        <span className="text-slate-500">({LEVEL_LABELS[e.educationLevel]})</span>
                      </span>
                      <span className="font-mono text-slate-500">{e.email}</span>
                    </label>
                  ))
                )}
              </div>
            )}

            {preview && (
              <div className="text-[11px] text-slate-600 space-y-1.5 bg-slate-50 border border-slate-200 rounded-lg p-3">
                <p>
                  Scanned: <strong className="font-mono">{preview.totalScanned}</strong> · Eligible:{' '}
                  <strong className="font-mono text-emerald-700">{preview.eligibleCount}</strong> · Excluded:{' '}
                  <strong className="font-mono">{preview.totalExcluded}</strong>
                  {preview.recipients.length > 0 && ` · Showing ${preview.recipients.length} in preview`}
                </p>
                {Object.keys(preview.excludedCounts).length > 0 && (
                  <p className="text-slate-500">
                    Automatically excluded:{' '}
                    {Object.entries(preview.excludedCounts)
                      .map(([reason, count]) => `${reason.replace(/_/g, ' ')}: ${count}`)
                      .join(' · ')}
                  </p>
                )}
                {preview.nextCursor && (
                  <button
                    type="button"
                    disabled={loadingMorePreview}
                    onClick={() => void loadMorePreviewRecipients()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium border border-slate-300 bg-white rounded hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                  >
                    {loadingMorePreview ? 'Loading...' : 'Load more preview recipients'}
                  </button>
                )}
              </div>
            )}

            <label className="flex items-start gap-2.5 text-xs text-slate-700 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyInApp}
                onChange={(e) => setNotifyInApp(e.target.checked)}
                className="mt-0.5 rounded border-slate-300"
              />
              <span>
                Also send an optional in-app notification to existing approved Parent &amp; Student portal users.
                (Families without portal accounts still receive emails when eligible.)
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              disabled={savingDraft || !configStatus?.durableStoreAvailable || configStatus?.suppressionSaltConfigured === false}
              onClick={() => void createDraft(false)}
              className="px-4 py-2.5 text-xs font-medium text-[#0B1F3A] border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              Save Draft
            </button>
            <button
              type="button"
              disabled={savingDraft || !sendingReady}
              onClick={() => void createDraft(true)}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {savingDraft ? 'Preparing...' : 'Review & Send Official Announcement'}
            </button>
            <button
              type="button"
              onClick={() => setShowEmailPreview((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-600 hover:text-[#0B1F3A] cursor-pointer ml-auto"
            >
              <Eye className="w-3.5 h-3.5" />
              {showEmailPreview ? 'Hide Preview' : 'Show Preview'}
            </button>
          </div>
        </div>

        {/* Safe React Email Preview (plain JSX text nodes only) */}
        {showEmailPreview && (
          <div className="xl:col-span-5 bg-slate-100 border border-slate-200 rounded-xl p-5 flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs font-semibold text-[#0B1F3A] inline-flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5" /> Email Preview
              </p>
              <span className="text-[11px] text-slate-500">Safe rendered preview</span>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs flex-1">
              <div className="bg-[#0B1F3A] px-5 py-4 border-b-2 border-[#C8A24A]">
                <p className="text-[10px] tracking-wider uppercase font-semibold text-[#C8A24A]">
                  {typeLabel(annType)}
                </p>
                <p className="text-base font-semibold text-white mt-1">Sri Gayatri Tuition Center</p>
              </div>
              <div className="p-5 space-y-3 text-sm text-slate-700 leading-relaxed">
                <h3 className="text-base font-semibold text-[#0B1F3A]">{title || '(No subject)'}</h3>
                {previewResolvedBody.split(/\n{2,}/).map((para, idx) => (
                  <p key={idx} className="whitespace-pre-line text-xs text-slate-700 leading-relaxed">
                    {para}
                  </p>
                ))}
                <div className="pt-2">
                  <span className="inline-block px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded-md">
                    Open Official Application Page
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 break-all">
                  Direct link: {applicationUrl.trim() || `${configStatus?.publicAppUrl || DEFAULT_PUBLIC_APP_URL}/apply`}
                </p>
              </div>
              <div className="bg-slate-50 border-t border-slate-200 px-5 py-3 text-[10px] text-slate-500 space-y-1">
                <p>
                  You are receiving this official email because you registered interest and consented to reopening and admission updates.
                </p>
                <p>
                  Do not want these announcements? <span className="underline text-[#0B1F3A]">Unsubscribe here</span> (does not delete your enquiry history).
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Announcement History */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Announcement History</h2>
            <p className="text-xs text-slate-500">
              Delivery metrics distinguish provider acceptance from webhook-confirmed delivery.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>

        {loading ? (
          <p className="p-6 text-sm text-slate-500">Loading announcements...</p>
        ) : backendError ? (
          <p className="p-6 text-sm text-amber-800 bg-amber-50/70">{backendError}</p>
        ) : announcements.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">No announcements have been created yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-4">Announcement</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Eligible</th>
                  <th className="py-3 px-4">Accepted</th>
                  <th className="py-3 px-4">Delivered</th>
                  <th className="py-3 px-4">Failed / Bounce</th>
                  <th className="py-3 px-4">Updated</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {announcements.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/60">
                    <td className="py-3 px-4 max-w-xs">
                      <p className="font-medium text-[#0B1F3A] truncate">{a.title}</p>
                      <p className="text-[11px] text-slate-500">{typeLabel(a.type)}</p>
                    </td>
                    <td className="py-3 px-4">
                      <span className={`inline-block px-2 py-0.5 rounded border capitalize ${statusBadgeClass(a.status)}`}>
                        {a.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono">
                      <div>{a.eligibleCount}</div>
                      {typeof a.totalScannedCount === 'number' && (
                        <div className="text-[10px] text-slate-500">
                          of {a.totalScannedCount} ({a.excludedCount ?? 0} excl.)
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono">
                      <div>{a.acceptedCount}</div>
                      {typeof a.processedCount === 'number' && (
                        <div className="text-[10px] text-slate-500">proc. {a.processedCount}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-emerald-700">{a.deliveredCount}</td>
                    <td className="py-3 px-4 font-mono text-red-700">
                      <div>{a.failedCount} / {a.bouncedCount + a.complainedCount}</div>
                      {(a.unknownOutcomeCount ?? 0) > 0 && (
                        <div className="text-[10px] text-orange-700">
                          {a.unknownOutcomeCount} unknown
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                      {formatDateTime(a.sentAt || a.updatedAt || a.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {a.status === 'draft' && (
                          <>
                            <button
                              type="button"
                              disabled={!sendingReady || sendingId === a.id}
                              onClick={() =>
                                setConfirmModal({
                                  announcementId: a.id,
                                  type: a.type,
                                  title: a.title,
                                  applicationUrl:
                                    a.applicationUrl || `${configStatus?.publicAppUrl || DEFAULT_PUBLIC_APP_URL}/apply`,
                                  eligibleCount: a.eligibleCount,
                                  notifyInApp: Boolean(a.notifyInApp),
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#0B1F3A] text-white rounded hover:bg-[#1A3A68] disabled:opacity-50 cursor-pointer"
                            >
                              <Send className="w-3 h-3" /> Send
                            </button>
                            <button
                              type="button"
                              disabled={cancellingId === a.id}
                              onClick={() => void handleCancelDraft(a)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 text-slate-700 rounded hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" /> Cancel
                            </button>
                          </>
                        )}
                        {(a.status === 'sending' || a.status === 'recovering') && (
                          <button
                            type="button"
                            disabled={recoveringId === a.id}
                            onClick={() => void handleRecoverStaleSend(a)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-orange-300 bg-orange-50 text-orange-900 rounded hover:bg-orange-100 disabled:opacity-50 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" /> {recoveringId === a.id ? 'Recovering...' : 'Recover Stale Send'}
                          </button>
                        )}
                        {a.status !== 'draft' && (
                          <button
                            type="button"
                            onClick={() => void openDeliveries(a)}
                            className="px-2.5 py-1 border border-slate-300 text-[#0B1F3A] rounded hover:bg-slate-100 cursor-pointer"
                          >
                            Deliveries
                          </button>
                        )}
                        {a.failedCount > 0 && a.status !== 'cancelled' && a.status !== 'sending' && a.status !== 'recovering' && (
                          <button
                            type="button"
                            disabled={retryingId === a.id || !sendingReady}
                            onClick={() => void handleRetryFailed(a)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-amber-300 bg-amber-50 text-amber-900 rounded hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" /> Retry Failed
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Explicit Confirmation Modal Before Sending Bulk Emails */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-xl font-semibold text-[#0B1F3A]">
              Confirm Official Announcement Send
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              You are about to dispatch official announcement emails via the backend email service. Please review carefully before confirming:
            </p>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs space-y-1.5">
              <p><span className="text-slate-500">Type:</span> <strong className="text-[#0B1F3A]">{typeLabel(confirmModal.type)}</strong></p>
              <p><span className="text-slate-500">Subject:</span> <strong className="text-[#0B1F3A]">{confirmModal.title}</strong></p>
              <p><span className="text-slate-500">Application link:</span> <span className="font-mono break-all">{confirmModal.applicationUrl}</span></p>
              <p><span className="text-slate-500">Eligible email recipients:</span> <strong className="text-[#0B1F3A] font-mono">{confirmModal.eligibleCount}</strong></p>
              <p><span className="text-slate-500">In-app portal notification:</span> <strong>{confirmModal.notifyInApp ? 'Yes (approved Parent/Student users)' : 'No'}</strong></p>
            </div>
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
              The backend re-verifies consent, valid email format, unsubscribe status, and bounce suppression immediately before dispatching. Duplicate sends are blocked automatically.
            </p>
            <div className="flex justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={sendingId === confirmModal.announcementId}
                onClick={() => void handleConfirmSend()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" /> Confirm &amp; Send Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Per-Recipient Delivery Detail Panel */}
      {activeDeliveryAnn && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-xl">
            <div className="p-5 border-b border-slate-200 flex items-start justify-between gap-4">
              <div>
                <h3 className="font-display text-lg font-semibold text-[#0B1F3A]">
                  Delivery Details: {activeDeliveryAnn.title}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Provider-accepted emails remain &ldquo;accepted&rdquo; until confirmed by verified webhook events.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveDeliveryAnn(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close delivery details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {!deliveriesLoading && deliveries.length > 0 && (
              <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center gap-1.5 text-[11px]">
                {(
                  [
                    'all',
                    'delivered',
                    'accepted',
                    'failed',
                    'bounced',
                    'complained',
                    'unknown_outcome',
                    'pending',
                    'in_flight',
                  ] as const
                ).map((key) => {
                  const count = deliveryStatusCounts[key] || 0;
                  if (key !== 'all' && count === 0) return null;
                  const active = deliveryStatusFilter === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDeliveryStatusFilter(key)}
                      className={`px-2.5 py-1 rounded-md border capitalize cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#0B1F3A] text-white border-[#0B1F3A] font-medium'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {key === 'all' ? 'All' : key.replace(/_/g, ' ')} ({count})
                    </button>
                  );
                })}
              </div>
            )}
            <div className="overflow-auto flex-1">
              {deliveriesLoading ? (
                <p className="p-6 text-sm text-slate-500">Loading delivery ledger...</p>
              ) : deliveries.length === 0 ? (
                <p className="p-6 text-sm text-slate-500">No recipient delivery records found for this announcement.</p>
              ) : filteredDeliveries.length === 0 ? (
                <p className="p-6 text-sm text-slate-500">
                  No delivery records match status &ldquo;{deliveryStatusFilter.replace(/_/g, ' ')}&rdquo;.
                </p>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold sticky top-0">
                      <th className="py-2.5 px-4">Student</th>
                      <th className="py-2.5 px-4">Masked Email</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4">Attempts</th>
                      <th className="py-2.5 px-4">Provider ID / Error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredDeliveries.map((d) => {
                      const isNonRetryable =
                        d.status === 'unknown_outcome' ||
                        d.status === 'bounced' ||
                        d.status === 'complained' ||
                        (d.status === 'failed' && d.retryable === false);
                      return (
                        <tr key={d.id}>
                          <td className="py-2.5 px-4 font-medium text-[#0B1F3A]">{d.studentName || '—'}</td>
                          <td className="py-2.5 px-4 font-mono text-slate-600">{d.recipientMasked}</td>
                          <td className="py-2.5 px-4">
                            <div className="flex flex-col items-start gap-1">
                              <span className={`inline-block px-2 py-0.5 rounded border capitalize ${statusBadgeClass(d.status)}`}>
                                {d.status.replace(/_/g, ' ')}
                              </span>
                              {isNonRetryable && (
                                <span className="text-[10px] text-slate-500">
                                  {d.status === 'unknown_outcome' ? 'Not auto-retried' : 'Permanent'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 font-mono">{d.attempts}</td>
                          <td className="py-2.5 px-4 text-slate-600">
                            {d.errorMessage ? (
                              <span className="text-red-700">{d.errorCode ? `[${d.errorCode}] ` : ''}{d.errorMessage}</span>
                            ) : (
                              <span className="font-mono text-[11px] text-slate-500">{d.providerMessageId || '—'}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {deliveriesNextCursor && !deliveriesLoading && (
                <div className="p-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500">Showing {deliveries.length} delivery record(s); more available.</span>
                  <button
                    type="button"
                    disabled={loadingMoreDeliveries}
                    onClick={() => void loadMoreDeliveries()}
                    className="px-3 py-1.5 font-medium border border-slate-300 bg-white rounded-md hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                  >
                    {loadingMoreDeliveries ? 'Loading...' : 'Load more deliveries'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
