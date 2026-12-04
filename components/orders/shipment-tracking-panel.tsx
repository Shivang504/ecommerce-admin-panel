'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock3,
  Download,
  ExternalLink,
  Loader2,
  MapPin,
  RefreshCw,
  Truck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

type TrackingEvent = {
  status: string;
  location?: string;
  timestamp: string;
  description?: string;
};

type TrackingData = {
  courierName?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  currentStatus?: string;
  currentLocation?: string;
  destination?: string;
  estimatedDelivery?: string;
  events?: TrackingEvent[];
  refreshedAt?: string;
};

type Props = {
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  initial?: TrackingData;
};

const stages = ['Order placed', 'Packed', 'Shipped', 'In transit', 'Delivered'];

function stageIndex(status = '') {
  const value = status.toLowerCase().replaceAll('_', ' ');
  if (value.includes('deliver') && !value.includes('out for')) return 4;
  if (value.includes('transit') || value.includes('out for')) return 3;
  if (value.includes('ship') || value.includes('pickup')) return 2;
  if (value.includes('pack') || value.includes('ready')) return 1;
  return 0;
}

function formatDate(value?: string, includeTime = true) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    ...(includeTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
}

export function ShipmentTrackingPanel({
  orderId,
  orderNumber,
  orderStatus,
  initial,
}: Props) {
  const [data, setData] = useState<TrackingData>(initial || {});
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const token = localStorage.getItem('adminToken');
      const response = await fetch(`/api/admin/orders/${orderId}/tracking`, {
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        credentials: 'include',
        cache: 'no-store',
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Live tracking is unavailable.');
      setData(payload);
    } catch (reason: any) {
      setError(reason?.message || 'Live tracking is unavailable.');
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const currentStatus = data.currentStatus || orderStatus;
  const activeStage = stageIndex(currentStatus);
  const events = data.events || [];
  // Never label the customer's destination as the courier's live location.
  const mapLocation = data.currentLocation;
  const mapUrl = mapLocation
    ? `https://maps.google.com/maps?q=${encodeURIComponent(mapLocation)}&z=11&output=embed`
    : '';

  const stageDates = useMemo(
    () =>
      stages.map(stage => {
        const key = stage.toLowerCase().split(' ')[0];
        return events.find(event =>
          `${event.status} ${event.description || ''}`.toLowerCase().includes(key)
        )?.timestamp;
      }),
    [events]
  );

  const downloadLabel = async () => {
    setDownloading(true);
    try {
      const token = localStorage.getItem('adminToken');
      const response = await fetch(`/api/admin/orders/${orderId}/label`, {
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        credentials: 'include',
      });
      const contentType = response.headers.get('content-type') || '';
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || 'Shipping label is unavailable.');
      }
      if (contentType.includes('application/pdf')) {
        const url = URL.createObjectURL(await response.blob());
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `shipping-label-${orderNumber}.pdf`;
        anchor.click();
        URL.revokeObjectURL(url);
        return;
      }
      const payload = await response.json();
      if (payload.labelUrl) window.open(payload.labelUrl, '_blank', 'noopener,noreferrer');
    } catch (reason: any) {
      setError(reason?.message || 'Shipping label is unavailable.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Card className='overflow-hidden border-violet-200'>
      <header className='flex flex-col gap-4 border-b border-violet-200 bg-violet-50 px-4 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between'>
        <div className='flex flex-wrap items-center gap-3'>
          <Truck className='h-6 w-6 text-violet-700' />
          <div>
            <h2 className='text-xl font-bold text-slate-950'>Order tracking</h2>
            <p className='text-sm text-slate-500'>Live updates from Shiprocket</p>
          </div>
          <span className='rounded-full bg-emerald-100 px-3 py-1 text-sm font-semibold capitalize text-emerald-700'>
            {currentStatus.replaceAll('_', ' ')}
          </span>
        </div>
        <div className='flex items-center gap-3'>
          {data.refreshedAt && (
            <span className='hidden text-xs text-slate-500 md:inline'>
              Last updated {formatDate(data.refreshedAt)}
            </span>
          )}
          <Button variant='outline' size='sm' onClick={refresh} disabled={loading}>
            {loading ? (
              <Loader2 className='mr-2 h-4 w-4 animate-spin' />
            ) : (
              <RefreshCw className='mr-2 h-4 w-4' />
            )}
            Refresh
          </Button>
        </div>
      </header>

      <div className='p-4 sm:p-6'>
        <div className='overflow-x-auto pb-2'>
        <ol className='grid min-w-[620px] grid-cols-5 gap-2' aria-label='Shipment progress'>
          {stages.map((stage, index) => {
            const complete = index <= activeStage;
            const active = index === activeStage;
            return (
              <li key={stage} className='relative text-center'>
                {index > 0 && (
                  <span
                    className={`absolute left-[-55%] top-5 h-0.5 w-full ${
                      complete ? 'bg-violet-600' : 'bg-slate-200'
                    }`}
                  />
                )}
                <span
                  className={`relative mx-auto flex h-10 w-10 items-center justify-center rounded-full ${
                    complete
                      ? active
                        ? 'bg-violet-700 text-white ring-4 ring-violet-100'
                        : 'bg-emerald-500 text-white'
                      : 'bg-slate-100 text-slate-400'
                  }`}
                >
                  {complete ? <Check className='h-5 w-5' /> : index + 1}
                </span>
                <span className={`mt-3 block text-sm font-semibold ${complete ? 'text-slate-900' : 'text-slate-400'}`}>
                  {stage}
                </span>
                <span className='mt-1 block text-xs text-slate-400'>
                  {stageDates[index] ? formatDate(stageDates[index]) : index === 4 && data.estimatedDelivery ? `Expected ${formatDate(data.estimatedDelivery, false)}` : ''}
                </span>
              </li>
            );
          })}
        </ol>
        </div>

        {error && (
          <div className='mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900'>
            {error}
          </div>
        )}

        <div className='mt-8 grid gap-6 lg:grid-cols-3'>
          <div className='space-y-6 lg:col-span-2'>
            <div className='grid gap-6 xl:grid-cols-2'>
              <section>
                <div className='flex items-center justify-between'>
                  <h3 className='text-lg font-bold text-slate-950'>Tracking updates</h3>
                  <span className='text-xs font-semibold text-violet-700'>Live history</span>
                </div>
                {events.length ? (
                  <ol className='mt-5'>
                    {events.map((event, index) => (
                      <li key={`${event.timestamp}-${index}`} className='relative border-l-2 border-violet-100 pb-6 pl-7 last:pb-0'>
                        <span className={`absolute -left-2 top-0 h-4 w-4 rounded-full ${index === 0 ? 'bg-violet-700 ring-4 ring-violet-100' : 'bg-slate-300'}`} />
                        <p className='text-sm font-semibold text-slate-900'>{event.status || event.description}</p>
                        {event.description && event.description !== event.status && (
                          <p className='mt-1 text-sm text-slate-600'>{event.description}</p>
                        )}
                        <p className='mt-1 text-xs text-slate-500'>
                          {formatDate(event.timestamp)}
                          {event.location ? ` · ${event.location}` : ''}
                        </p>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <div className='mt-5 rounded-lg bg-slate-50 p-5 text-sm text-slate-500'>
                    Courier has not published tracking events yet.
                  </div>
                )}
              </section>

              <section className='overflow-hidden rounded-lg border border-slate-200'>
                <div className='flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3'>
                  <div>
                    <h3 className='font-semibold text-slate-950'>Current location</h3>
                    <p className='mt-1 text-sm text-slate-500'>{mapLocation || 'Waiting for courier scan'}</p>
                  </div>
                  <MapPin className='h-5 w-5 shrink-0 text-violet-700' />
                </div>
                {mapUrl ? (
                  <iframe
                    key={mapUrl}
                    title={`Latest courier location: ${mapLocation}`}
                    src={mapUrl}
                    className='h-80 w-full border-0'
                    loading='lazy'
                    referrerPolicy='no-referrer-when-downgrade'
                  />
                ) : (
                  <div className='flex h-80 items-center justify-center px-6 text-center text-sm text-slate-500'>
                    Map will appear after Shiprocket publishes a location.
                  </div>
                )}
              </section>
            </div>

            {data.trackingUrl && (
              <a
                href={data.trackingUrl}
                target='_blank'
                rel='noreferrer'
                className='flex items-center justify-between rounded-lg bg-violet-700 px-5 py-3 text-sm font-semibold text-white transition-colors duration-300 hover:bg-violet-800 focus:outline-none focus:ring-2 focus:ring-violet-600 focus:ring-offset-2'
              >
                Track live on courier website
                <ExternalLink className='h-4 w-4' />
              </a>
            )}
          </div>

          <aside className='space-y-4'>
            <section className='rounded-lg border border-slate-200 p-5'>
              <div className='flex items-center justify-between gap-3'>
                <h3 className='text-lg font-bold text-slate-950'>Courier details</h3>
                <Button size='sm' onClick={downloadLabel} disabled={downloading}>
                  {downloading ? (
                    <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                  ) : (
                    <Download className='mr-2 h-4 w-4' />
                  )}
                  Label
                </Button>
              </div>
              <dl className='mt-5 space-y-4 text-sm'>
                <div><dt className='text-slate-500'>Courier</dt><dd className='mt-1 font-semibold text-slate-900'>{data.courierName || 'Not assigned'}</dd></div>
                <div><dt className='text-slate-500'>Tracking number</dt><dd className='mt-1 break-all font-mono text-xs font-semibold text-slate-900'>{data.trackingNumber || 'Not assigned'}</dd></div>
                <div><dt className='text-slate-500'>Estimated delivery</dt><dd className='mt-1 font-semibold text-slate-900'>{formatDate(data.estimatedDelivery) || 'Not available'}</dd></div>
              </dl>
            </section>

            <section className='rounded-lg border border-emerald-200 bg-emerald-50 p-5'>
              <div className='flex gap-3'>
                {activeStage >= 4 ? (
                  <Check className='h-6 w-6 shrink-0 text-emerald-600' />
                ) : (
                  <Clock3 className='h-6 w-6 shrink-0 text-emerald-600' />
                )}
                <div>
                  <h3 className='font-semibold text-emerald-900'>
                    {activeStage >= 4 ? 'Order delivered' : 'Shipment in progress'}
                  </h3>
                  <p className='mt-1 text-sm text-emerald-800'>
                    {activeStage >= 4
                      ? 'The courier marked this order as delivered.'
                      : 'This panel refreshes automatically every 60 seconds.'}
                  </p>
                </div>
              </div>
            </section>
          </aside>
        </div>
      </div>
    </Card>
  );
}
