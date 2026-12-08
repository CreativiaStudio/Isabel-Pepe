'use client';

import Script from 'next/script';
import { Suspense, useEffect, useRef } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  callFbqSafe,
  captureAttributionParams,
  getStoredConsent,
  isProductionMetaHost,
  trackPageView,
  type ConsentCategories,
} from '@/lib/tracking';

const GTM_ID = process.env.NEXT_PUBLIC_GTM_ID;
const META_PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID;

function applyConsentSignals(categories?: ConsentCategories | null) {
  if (typeof window === 'undefined') return;
  const w = window as any;

  const analyticsGranted = Boolean(categories?.analytics);
  const marketingGranted = Boolean(categories?.marketing);
  const functionalGranted = Boolean(categories?.functional);

  if (typeof w.gtag === 'function') {
    w.gtag('consent', 'update', {
      ad_storage: marketingGranted ? 'granted' : 'denied',
      ad_user_data: marketingGranted ? 'granted' : 'denied',
      ad_personalization: marketingGranted ? 'granted' : 'denied',
      analytics_storage: analyticsGranted ? 'granted' : 'denied',
      functionality_storage: functionalGranted ? 'granted' : 'denied',
      personalization_storage: functionalGranted ? 'granted' : 'denied',
      security_storage: 'granted',
    });
  }

  if (isProductionMetaHost()) {
    callFbqSafe('consent', marketingGranted ? 'grant' : 'revoke');
    if (marketingGranted && !w.__ipMetaPageViewSent) {
      trackPageView(undefined, { metaOnly: true });
    }
  }

  if (w.ttq) {
    try {
      if (marketingGranted) {
        w.ttq.grantConsent?.();
        if (!w.__ipTikTokPageSent) {
          w.__ipTikTokPageSent = true;
          w.ttq.page?.();
        }
      } else {
        w.ttq.revokeConsent?.();
      }
    } catch {
      // ignore
    }
  }

  if (marketingGranted) {
    captureAttributionParams();
  }
}

function RouteNavigationTracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const isInitialMount = useRef(true);

  useEffect(() => {
    const couponParam = searchParams?.get('coupon');
    if (couponParam && typeof window !== 'undefined') {
      sessionStorage.setItem('isabel_recovery_coupon', couponParam.trim().toUpperCase());
    }
    captureAttributionParams();

    if (isInitialMount.current) {
      isInitialMount.current = false;
      trackPageView();
      return;
    }

    trackPageView();
  }, [pathname, searchParams]);

  return null;
}

export default function TrackingScripts() {
  useEffect(() => {
    captureAttributionParams();

    const stored = getStoredConsent();
    if (stored?.categories) {
      applyConsentSignals(stored.categories);
    }

    const onConsentUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (detail?.categories) {
        applyConsentSignals(detail.categories);
      }
    };

    window.addEventListener('isabel_cookie_consent', onConsentUpdate);
    return () => window.removeEventListener('isabel_cookie_consent', onConsentUpdate);
  }, []);

  return (
    <>
      <Suspense fallback={null}>
        <RouteNavigationTracker />
      </Suspense>

      {/* 1. Google Consent Mode v2 Default (MUST execute BEFORE GTM) */}
      <Script
        id="google-consent-mode-default"
        strategy="beforeInteractive"
        dangerouslySetInnerHTML={{
          __html: `
            window.dataLayer = window.dataLayer || [];
            function gtag(){dataLayer.push(arguments);}
            window.gtag = window.gtag || gtag;
            gtag('consent', 'default', {
              ad_storage: 'denied',
              ad_user_data: 'denied',
              ad_personalization: 'denied',
              analytics_storage: 'denied',
              functionality_storage: 'denied',
              personalization_storage: 'denied',
              security_storage: 'granted',
              wait_for_update: 500,
              region: ['EEA']
            });
          `,
        }}
      />

      {/* 2. Google Tag Manager (only if NEXT_PUBLIC_GTM_ID is set) */}
      {GTM_ID ? (
        <Script
          id="gtm-loader"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              (function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
              new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
              j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
              'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
              })(window,document,'script','dataLayer','${GTM_ID}');
            `,
          }}
        />
      ) : null}

      {/* 3. Meta Pixel (consent revoked until opt-in; PageView handled with shared event_id) */}
      {META_PIXEL_ID ? (
        <Script
          id="meta-pixel-init"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                var __ipHost = (window.location.hostname || '').toLowerCase();
                if (__ipHost !== 'www.isabelpepe.com' && __ipHost !== 'isabelpepe.com') return;
                !function(f,b,e,v,n,t,s)
                {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
                n.callMethod.apply(n,arguments):n.queue.push(arguments)};
                if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
                n.queue=[];t=b.createElement(e);t.async=!0;
                t.src=v;s=b.getElementsByTagName(e)[0];
                s.parentNode.insertBefore(t,s)}(window, document,'script',
                'https://connect.facebook.net/en_US/fbevents.js');
                fbq('consent', 'revoke');
                fbq('init', '${META_PIXEL_ID}');
                try {
                  var cRaw = localStorage.getItem('isabel_pepe_cookie_consent');
                  if (cRaw) {
                    var cParsed = JSON.parse(cRaw);
                    if (cParsed && cParsed.categories && cParsed.categories.marketing) {
                      fbq('consent', 'grant');
                    }
                  }
                } catch (e) {}
              })();
            `,
          }}
        />
      ) : null}
    </>
  );
}
