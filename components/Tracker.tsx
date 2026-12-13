'use client';

// =========================================================================
// ISABEL PEPE LUXURY E-COMMERCE - FIRST-PARTY CLIENT TRACKER
// File: components/Tracker.tsx
// =========================================================================

import { useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  getOrCreateVisitorId,
  getOrCreateSessionId,
  updateSessionActivity,
  storeSessionAttribution,
  getSessionAttribution,
  getDeviceType,
  clearAnalyticsCookies,
  STORAGE_KEYS,
} from '@/lib/session';
import { hasAnalyticsConsent } from '@/lib/tracking';
import { detectClientAutomation, isExcludedPath } from '@/lib/bot-filter';
import { classifyAttribution, isInternalDomain, extractReferrerHost } from '@/lib/attribution';
import { ClientTelemetry, TrackPayload } from '@/types/analytics';

/**
 * Extracts normalized client browser and OS name from User-Agent
 */
function getClientBrowserAndOs(): { browser: string; os: string } {
  if (typeof navigator === 'undefined') {
    return { browser: 'Unknown', os: 'Unknown' };
  }

  const ua = navigator.userAgent || '';
  let browser = 'Other';
  let os = 'Other';

  // Detect OS
  if (/Windows NT 10.0/i.test(ua)) os = 'Windows 10/11';
  else if (/Windows NT 6.3/i.test(ua)) os = 'Windows 8.1';
  else if (/Windows NT 6.1/i.test(ua)) os = 'Windows 7';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/iPhone/i.test(ua)) os = 'iOS (iPhone)';
  else if (/iPad/i.test(ua)) os = 'iOS (iPad)';
  else if (/Macintosh|Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Linux/i.test(ua)) os = 'Linux';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';

  // Detect Browser
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Chromium|Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome|Chromium|Edg\//i.test(ua)) browser = 'Safari';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Opera|OPR\//i.test(ua)) browser = 'Opera';
  else if (/Trident|MSIE/i.test(ua)) browser = 'Internet Explorer';

  return { browser, os };
}

/**
 * Collects complete client telemetry snapshot
 */
function gatherClientTelemetry(): ClientTelemetry {
  if (typeof window === 'undefined') {
    return { device_type: 'desktop' };
  }

  const { browser, os } = getClientBrowserAndOs();
  const screenWidth = window.screen?.width || window.innerWidth || 0;
  const screenHeight = window.screen?.height || window.innerHeight || 0;

  let timezone = 'Europe/Rome';
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome';
  } catch {
    // ignore
  }

  const isWebdriver = detectClientAutomation() || Boolean(navigator.webdriver);

  return {
    screen_resolution: `${screenWidth}x${screenHeight}`,
    viewport_width: window.innerWidth || 0,
    viewport_height: window.innerHeight || 0,
    pixel_ratio: window.devicePixelRatio || 1,
    device_type: getDeviceType(navigator.userAgent, window.innerWidth),
    browser,
    os,
    language: navigator.language || 'it-IT',
    timezone,
    is_webdriver: isWebdriver,
  };
}

function isAdminOrAutomatedClient(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    if (localStorage.getItem(STORAGE_KEYS.ADMIN_IGNORE) === '1') {
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return detectClientAutomation();
}

export default function Tracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [visitorId, setVisitorId] = useState<string>('');
  const [sessionId, setSessionId] = useState<string>('');
  const [consentId, setConsentId] = useState<string | null>(null);
  const [analyticsAllowed, setAnalyticsAllowed] = useState<boolean>(false);

  // References to preserve state across route changes and beforeunload
  const currentPathRef = useRef<string>('');
  const pageStartTimeRef = useRef<number>(Date.now());
  const initialReferrerRef = useRef<string>('');
  const visitorIdRef = useRef<string>('');
  const sessionIdRef = useRef<string>('');
  const consentIdRef = useRef<string | null>(null);
  const analyticsAllowedRef = useRef<boolean>(false);
  const ephemeralVisitorIdRef = useRef<string>('');
  const ephemeralSessionIdRef = useRef<string>('');
  const lastTrackedPathRef = useRef<string>('');

  const ensureEphemeralIds = () => {
    if (!ephemeralVisitorIdRef.current) {
      const rand =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      ephemeralVisitorIdRef.current = `anon_${rand}`;
    }
    if (!ephemeralSessionIdRef.current) {
      const rand =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      ephemeralSessionIdRef.current = `asid_${rand}`;
    }
    return {
      vid: ephemeralVisitorIdRef.current,
      sid: ephemeralSessionIdRef.current,
    };
  };

  // 1. Initial Setup on Mount: Referrer & Consent Listener (NEVER writes cookies or storage before GDPR analytics consent)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const rawReferrer = document.referrer || '';
    initialReferrerRef.current = rawReferrer;

    const syncConsentState = (allowed: boolean, newConsentId?: string | null) => {
      analyticsAllowedRef.current = allowed;
      setAnalyticsAllowed(allowed);
      if (newConsentId) {
        setConsentId(newConsentId);
        consentIdRef.current = newConsentId;
      }
      if (allowed) {
        const searchObj: Record<string, string> = {};
        if (searchParams) {
          searchParams.forEach((value, key) => {
            searchObj[key] = value;
          });
        }
        const cachedAttribution = getSessionAttribution();
        const refHost = extractReferrerHost(rawReferrer);
        const hasExternalReferrer = Boolean(rawReferrer && !isInternalDomain(refHost));
        const hasUtms = Object.keys(searchObj).some((k) =>
          ['utm_source', 'utm_medium', 'utm_campaign', 'gclid', 'fbclid', 'ttclid'].includes(k.toLowerCase())
        );
        const ua = navigator.userAgent || '';
        const isSocialApp = /musical_ly|tiktok|bytelocale|bytedance|trill|instagram|fban|fbav/i.test(ua);

        if (!cachedAttribution || hasExternalReferrer || hasUtms || (isSocialApp && cachedAttribution.traffic_channel === 'Direct')) {
          const attribution = classifyAttribution(rawReferrer, searchObj, ua);
          storeSessionAttribution(attribution);
        }

        const vid = getOrCreateVisitorId();
        const { sessionId: sid } = getOrCreateSessionId();
        setVisitorId(vid);
        setSessionId(sid);
        visitorIdRef.current = vid;
        sessionIdRef.current = sid;
      } else {
        clearAnalyticsCookies();
      }
    };

    const initialAllowed = hasAnalyticsConsent();
    const savedConsentId = initialAllowed ? localStorage.getItem(STORAGE_KEYS.CONSENT_ID) : null;
    syncConsentState(initialAllowed, savedConsentId);

    const handleConsentEvent = (e: CustomEvent<{ consentId?: string; categories?: { analytics?: boolean } }>) => {
      const allowed = typeof e.detail?.categories?.analytics === 'boolean'
        ? e.detail.categories.analytics
        : hasAnalyticsConsent();
      syncConsentState(allowed, allowed ? (e.detail?.consentId || localStorage.getItem(STORAGE_KEYS.CONSENT_ID)) : null);
    };

    window.addEventListener('isabel_cookie_consent', handleConsentEvent as EventListener);

    return () => {
      window.removeEventListener('isabel_cookie_consent', handleConsentEvent as EventListener);
    };
  }, []);

  // 2. Beacon / Page Exit handler (strictly gated on analytics consent)
  const sendExitBeacon = () => {
    if (typeof window === 'undefined' || !analyticsAllowedRef.current || isAdminOrAutomatedClient()) return;
    const path = currentPathRef.current;
    const vid = visitorIdRef.current || localStorage.getItem(STORAGE_KEYS.VISITOR_ID);
    const sid = sessionIdRef.current || sessionStorage.getItem(STORAGE_KEYS.SESSION_ID) || localStorage.getItem(STORAGE_KEYS.SESSION_ID);
    const cid = consentIdRef.current || localStorage.getItem(STORAGE_KEYS.CONSENT_ID);

    if (!path || !vid || !sid || isExcludedPath(path)) return;

    const durationSeconds = Math.max(0, Math.floor((Date.now() - pageStartTimeRef.current) / 1000));

    const exitPayload: TrackPayload = {
      path,
      visitorId: vid,
      sessionId: sid,
      consentId: cid,
      durationSeconds,
      isExit: true,
      telemetry: gatherClientTelemetry(),
    };

    const payloadJson = JSON.stringify(exitPayload);

    // Prioritize navigator.sendBeacon for reliable delivery during page unload
    if (navigator.sendBeacon) {
      const blob = new Blob([payloadJson], { type: 'application/json' });
      navigator.sendBeacon('/api/track', blob);
    } else {
      fetch('/api/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payloadJson,
        keepalive: true,
      }).catch(() => {});
    }
  };

  // 3. Register lifecycle exit listeners (beforeunload & visibilitychange)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleBeforeUnload = () => {
      sendExitBeacon();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        sendExitBeacon();
      } else if (document.visibilityState === 'visible') {
        // Reset page start time when coming back into focus (only update storage if analytics consented)
        pageStartTimeRef.current = Date.now();
        if (analyticsAllowedRef.current) {
          updateSessionActivity();
        }
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // 4. Send First-Party Page View on Route Change (cookieless RAM-only IDs before GDPR consent; persistent IDs only after consent)
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !pathname ||
      isAdminOrAutomatedClient() ||
      isExcludedPath(pathname)
    ) {
      return;
    }

    // Build full path including query parameters
    const queryString = searchParams?.toString() ? `?${searchParams.toString()}` : '';
    const fullPath = `${pathname}${queryString}`;

    // Resolve active IDs: persistent only when consented, RAM-only ephemeral otherwise
    const activeIds = analyticsAllowed
      ? {
          vid: visitorId || getOrCreateVisitorId(),
          sid: sessionId || getOrCreateSessionId().sessionId,
        }
      : ensureEphemeralIds();

    if (analyticsAllowed) {
      if (!visitorId) setVisitorId(activeIds.vid);
      if (!sessionId) setSessionId(activeIds.sid);
      visitorIdRef.current = activeIds.vid;
      sessionIdRef.current = activeIds.sid;
    }

    // Prevent duplicate pageview on same URL when consent state upgrades mid-page
    if (lastTrackedPathRef.current === fullPath) {
      return;
    }

    // Send previous page exit duration if transitioning within SPA (consented users only)
    if (analyticsAllowed && currentPathRef.current && currentPathRef.current !== fullPath) {
      sendExitBeacon();
    }

    lastTrackedPathRef.current = fullPath;
    currentPathRef.current = fullPath;
    pageStartTimeRef.current = Date.now();

    // Extract search params object
    const searchParamsObj: Record<string, string> = {};
    if (searchParams) {
      searchParams.forEach((val, key) => {
        searchParamsObj[key] = val;
      });
    }

    // Active referrer & consent (never touch localStorage before consent)
    const activeReferrer = document.referrer || initialReferrerRef.current || null;
    const activeConsentId = analyticsAllowed
      ? consentId || localStorage.getItem(STORAGE_KEYS.CONSENT_ID) || null
      : null;
    if (analyticsAllowed) {
      consentIdRef.current = activeConsentId;
    }

    const telemetry = gatherClientTelemetry();

    // Construct full TrackPayload
    const payload: TrackPayload = {
      path: fullPath,
      visitorId: activeIds.vid,
      sessionId: activeIds.sid,
      consentId: activeConsentId,
      referrer: activeReferrer,
      searchParams: searchParamsObj,
      telemetry,
      durationSeconds: 0,
      isExit: false,
    };

    // Dispatch POST request to /api/track
    fetch('/api/track', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })
      .then((res) => res.json())
      .then(() => {
        if (analyticsAllowedRef.current) {
          updateSessionActivity();
        }
      })
      .catch((err) => {
        // Fail silently in production, avoid disrupting user experience
        if (process.env.NODE_ENV === 'development') {
          console.warn('Analytics tracking warning:', err);
        }
      });
  }, [pathname, searchParams, visitorId, sessionId, consentId, analyticsAllowed]);

  return null; // Invisible analytics agent
}
