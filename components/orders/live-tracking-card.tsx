'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, Loader2, MapPin, RefreshCw, Truck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

type Event = {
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
  events?: Event[];
  refreshedAt?: string;
};

const stages = ['Order placed', 'Packed', 'Shipped', 'In transit', 'Delivered'];

function stageIndex(status = '') {
  const value = status.toLowerCase();
  if (value.includes('deliver') && !value.includes('out for')) return 4;
  if (value.includes('transit') || value.includes('out for')) return 3;
  if (value.includes('ship') || value.includes('pickup')) return 2;
  if (value.includes('pack') || value.includes('ready')) return 1;
  return 0;
}

function formatDate(value?: string) {
  if (!value) return 'Not available';
  return new Date(value).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function LiveTrackingCard({
  orderId,
  initial,
}: {
  orderId: string;
  initial?: TrackingData;
}) {
  const [data, setData] = useState<TrackingData>(initial || {});
  const [loading, setLoading] = useState(true);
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

  const activeStage = stageIndex(data.currentStatus);
  const events = data.events || [];
  const mapLocation = data.currentLocation || data.destination;
  const mapUrl = mapLocation
    ? `https://maps.google.com/maps?q=${encodeURIComponent(mapLocation)}&z=11&output=embed`
    : '';

  return (
    <Card className='overflow-hidden border-slate-200'>
      <div className='flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 p-6'>
        <div>
          <h2 className='flex items-center gap-2 text-xl font-bold text-slate-950'>
            <Truck className='h-5 w-5 text-blue-700' />
            Live shipment tracking
          </h2>
          <p className='mt-1 text-sm text-slate-500'>
            {data.currentStatus || 'Waiting for the first courier update'}
          </p>
        </div>
        <Button variant='outline' size='sm' onClick={refresh} disabled={loading}>
          {loading ? <Loader2 className='mr-2 h-4 w-4 animate-spin' /> : <RefreshCw className='mr-2 h-4 w-4' />}
          Refresh
        </Button>
      </div>

      <div className='p-6'>
        <ol className='grid grid-cols-5 gap-2' aria-label='Shipment progress'>
          {stages.map((stage, index) => {
            const complete = index <= activeStage;
            return (
              <li key={stage} className='relative text-center'>
                {index > 0 && (
                  <span className={`absolute left-[-55%] top-4 h-0.5 w-full ${complete ? 'bg-blue-700' : 'bg-slate-200'}`} />
                )}
                <span className={`relative mx-auto flex h-8 w-8 items-center justify-center rounded-full ${complete ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-400'}`}>
                  {complete ? <Check className='h-4 w-4' /> : index + 1}
                </span>
                <span className={`mt-2 block text-xs font-semibold ${complete ? 'text-slate-900' : 'text-slate-400'}`}>{stage}</span>
              </li>
            );
          })}
        </ol>

        {error ? (
          <div className='mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900'>
            {error}
          </div>
        ) : (
          <>
            <section className='mt-8 overflow-hidden rounded-lg border border-slate-200 bg-slate-50'>
              <div className='flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3'>
                <div>
                  <h3 className='font-semibold text-slate-950'>Latest courier location</h3>
                  <p className='text-sm text-slate-500'>
                    {mapLocation || 'Waiting for the courier location'}
                  </p>
                </div>
                <span className='text-xs text-slate-500'>Based on latest Shiprocket scan</span>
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
                  Map will appear after Shiprocket publishes the first location scan.
                </div>
              )}
            </section>

          <div className='mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]'>
            <section>
              <h3 className='font-semibold text-slate-950'>Tracking updates</h3>
              {events.length ? (
                <ol className='mt-4 space-y-0'>
                  {events.map((event, index) => (
                    <li key={`${event.timestamp}-${index}`} className='relative border-l-2 border-slate-200 pb-6 pl-6 last:pb-0'>
                      <span className={`absolute -left-[7px] top-0 h-3 w-3 rounded-full ${index === 0 ? 'bg-blue-700' : 'bg-slate-300'}`} />
                      <p className='text-sm font-semibold text-slate-900'>{event.status || event.description}</p>
                      {event.description && event.description !== event.status && <p className='mt-1 text-sm text-slate-600'>{event.description}</p>}
                      <p className='mt-1 text-xs text-slate-500'>{formatDate(event.timestamp)}{event.location ? ` · ${event.location}` : ''}</p>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className='mt-4 text-sm text-slate-500'>Courier has not published tracking events yet.</p>
              )}
            </section>

            <aside className='rounded-lg bg-slate-50 p-4'>
              <h3 className='font-semibold text-slate-950'>Courier details</h3>
              <dl className='mt-4 space-y-3 text-sm'>
                <div><dt className='text-slate-500'>Courier</dt><dd className='font-medium text-slate-900'>{data.courierName || 'Not assigned'}</dd></div>
                <div><dt className='text-slate-500'>Tracking number</dt><dd className='break-all font-mono text-xs font-semibold text-slate-900'>{data.trackingNumber || 'Not assigned'}</dd></div>
                <div><dt className='text-slate-500'>Current location</dt><dd className='flex items-start gap-1 font-medium text-slate-900'><MapPin className='mt-0.5 h-4 w-4 shrink-0 text-blue-700' />{data.currentLocation || 'Awaiting courier scan'}</dd></div>
                <div><dt className='text-slate-500'>Estimated delivery</dt><dd className='font-medium text-slate-900'>{formatDate(data.estimatedDelivery)}</dd></div>
              </dl>
              {data.trackingUrl && (
                <a href={data.trackingUrl} target='_blank' rel='noreferrer' className='mt-5 inline-flex items-center gap-2 text-sm font-semibold text-blue-700 hover:text-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-600'>
                  Track on courier website <ExternalLink className='h-4 w-4' />
                </a>
              )}
              {data.refreshedAt && <p className='mt-5 text-xs text-slate-400'>Updated {formatDate(data.refreshedAt)}</p>}
            </aside>
          </div>
          </>
        )}
      </div>
    </Card>
  );
}
