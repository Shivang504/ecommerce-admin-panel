'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  ArrowUpRight,
  ArrowDownRight,
  Download,
  ChevronLeft,
  ChevronRight,
  MoreVertical,
  Store,
  ShoppingBag,
  Clock,
  XCircle,
  RotateCcw,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { useSettings } from '@/components/settings/settings-provider';
import { useToast } from '@/hooks/use-toast';
import { exportDashboardToPdf, type DashboardPdfData } from '@/lib/dashboard-pdf-export';
import { parseRevenueQuery, type RevenueGroupBy } from '@/lib/dashboard-revenue';
import { parseOrderDateRange } from '@/lib/order-date-range';

/** Matches storefront `--web` (see globals.css) */
const BRAND_WEB = '#6d28d9';
const BRAND_MUTED = '#7c3aed';

interface DashboardData {
  stats: {
    totalOrders: { value: string; change: string; trend: 'up' | 'down' };
    pendingOrders: { value: string; change: string; trend: 'up' | 'down' };
    cancelledOrders: { value: string; change: string; trend: 'up' | 'down' };
    returnedItems: { value: string; change: string; trend: 'up' | 'down' };
  };
  revenueData: Array<{ month: string; income: number; expense: number }>;
  categoryDistribution: Array<{ name: string; value: number; color: string; count?: number }>;
  topProducts: Array<{
    supplier: string;
    products: string;
    nextShipment: string;
    contact: string;
    rating: number;
    revenue?: number;
  }>;
  recentOrders: Array<{ id: string; customer: string; product: string; price: number; status: string; date?: string }>;
  topDeals?: Array<{ name: string; category: string; price: string; icon?: string; sales?: number }>;
  filter?: { monthKey: string; monthLabel: string; canGoNext: boolean };
}

function currentMonthKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonthKey(monthKey: string, deltaMonths: number) {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthDateBounds(monthKey: string) {
  const [year, month] = monthKey.split('-').map(Number);
  const lastDay = new Date(year, month, 0).getDate();
  return {
    startDate: `${monthKey}-01`,
    endDate: `${monthKey}-${String(lastDay).padStart(2, '0')}`,
  };
}

function ordersHref(monthKey: string, status?: string) {
  const { startDate, endDate } = monthDateBounds(monthKey);
  const params = new URLSearchParams({ startDate, endDate });
  if (status) params.set('status', status);
  return `/admin/orders?${params.toString()}`;
}

export function DashboardClient() {
  const { settings } = useSettings();
  const { toast } = useToast();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState(() => currentMonthKey());
  const [revenueGroupBy, setRevenueGroupBy] = useState<RevenueGroupBy>('monthly');
  const [revenueStartDate, setRevenueStartDate] = useState('');
  const [revenueEndDate, setRevenueEndDate] = useState('');
  const [appliedRevenueRange, setAppliedRevenueRange] = useState<{ startDate: string; endDate: string } | null>(null);
  const [revenueRangeError, setRevenueRangeError] = useState('');
  const [revenueRangeLabel, setRevenueRangeLabel] = useState('Last 7 months');
  const [revenueLoading, setRevenueLoading] = useState(false);
  const [recentStartDate, setRecentStartDate] = useState('');
  const [recentEndDate, setRecentEndDate] = useState('');
  const [appliedRecentRange, setAppliedRecentRange] = useState<{ startDate: string; endDate: string } | null>(null);
  const [recentRangeError, setRecentRangeError] = useState('');
  const [recentOrdersLoading, setRecentOrdersLoading] = useState(false);
  const [monthRecentOrders, setMonthRecentOrders] = useState<DashboardData['recentOrders']>([]);

  const siteLabel = settings.siteName?.trim() || 'Store';
  const dashboardTitle = `${siteLabel} · Admin`;
  const monthLabel = data?.filter?.monthLabel;
  const canGoNextMonth = selectedMonth < currentMonthKey();

  useEffect(() => {
    setRecentStartDate('');
    setRecentEndDate('');
    setRecentRangeError('');
    setAppliedRecentRange(null);
  }, [selectedMonth]);

  useEffect(() => {
    const fetchDashboard = async () => {
      try {
        setLoading(true);
        const token = typeof window !== 'undefined' ? localStorage.getItem('adminToken') : null;
        const qs = new URLSearchParams({ month: selectedMonth });
        const response = await fetch(`/api/admin/dashboard?${qs.toString()}`, {
          headers: {
            'Content-Type': 'application/json',
            ...(token && { Authorization: `Bearer ${token}` }),
          },
          credentials: 'include',
          cache: 'no-store',
        });

        if (!response.ok) throw new Error('Failed to fetch dashboard data');

        const dashboardData = await response.json();

        const transformedData: DashboardData = {
          stats: dashboardData.stats || {
            totalOrders: { value: '0', change: '0%', trend: 'up' },
            pendingOrders: { value: '0', change: '0%', trend: 'up' },
            cancelledOrders: { value: '0', change: '0%', trend: 'up' },
            returnedItems: { value: '0', change: '0%', trend: 'up' },
          },
          revenueData: dashboardData.revenueData || [],
          categoryDistribution: dashboardData.categoryDistribution || [],
          topProducts: dashboardData.topProducts || [],
          recentOrders: dashboardData.recentOrders || [],
          topDeals: dashboardData.topDeals || [],
          filter: dashboardData.filter,
        };

        setData(transformedData);
        setMonthRecentOrders(transformedData.recentOrders);
      } catch (error) {
        console.error('[Dashboard] Failed to fetch:', error);
        setMonthRecentOrders([]);
        setData({
          stats: {
            totalOrders: { value: '0', change: '0%', trend: 'up' },
            pendingOrders: { value: '0', change: '0%', trend: 'up' },
            cancelledOrders: { value: '0', change: '0%', trend: 'up' },
            returnedItems: { value: '0', change: '0%', trend: 'up' },
          },
          revenueData: [],
          categoryDistribution: [],
          topProducts: [],
          recentOrders: [],
        });
      } finally {
        setLoading(false);
      }
    };

    fetchDashboard();
  }, [selectedMonth]);

  useEffect(() => {
    if (!appliedRecentRange) {
      setRecentOrdersLoading(false);
      setData(current => current && { ...current, recentOrders: monthRecentOrders });
      return;
    }
    const controller = new AbortController();
    const loadRecentOrders = async () => {
      setRecentOrdersLoading(true);
      try {
        const token = localStorage.getItem('adminToken');
        const params = new URLSearchParams({
          startDate: appliedRecentRange.startDate,
          endDate: appliedRecentRange.endDate,
        });
        const response = await fetch(`/api/admin/dashboard/recent-orders?${params.toString()}`, {
          headers: {
            'Content-Type': 'application/json',
            ...(token && { Authorization: `Bearer ${token}` }),
          },
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Failed to load recent orders.');
        if (controller.signal.aborted) return;
        setData(current => current && { ...current, recentOrders: payload.recentOrders || [] });
      } catch (error) {
        if (controller.signal.aborted) return;
        toast({
          title: 'Recent orders not updated',
          description: error instanceof Error ? error.message : 'Failed to load recent orders.',
          variant: 'destructive',
        });
      } finally {
        if (!controller.signal.aborted) setRecentOrdersLoading(false);
      }
    };
    loadRecentOrders();
    return () => controller.abort();
    // Reload recent orders when a custom date range is applied or cleared.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appliedRecentRange, monthRecentOrders]);

  useEffect(() => {
    if (!data) return;
    const controller = new AbortController();
    const loadRevenue = async () => {
      setRevenueLoading(true);
      try {
        const token = localStorage.getItem('adminToken');
        const params = new URLSearchParams({ groupBy: revenueGroupBy, month: selectedMonth });
        if (appliedRevenueRange) {
          params.set('startDate', appliedRevenueRange.startDate);
          params.set('endDate', appliedRevenueRange.endDate);
        }
        const response = await fetch(`/api/admin/dashboard/revenue?${params.toString()}`, {
          headers: {
            'Content-Type': 'application/json',
            ...(token && { Authorization: `Bearer ${token}` }),
          },
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Failed to load revenue and shipping.');
        if (controller.signal.aborted) return;
        setData(current => current && { ...current, revenueData: payload.revenueData || [] });
        setRevenueRangeLabel(payload.rangeLabel || 'Selected range');
      } catch (error) {
        if (controller.signal.aborted) return;
        toast({
          title: 'Revenue chart not updated',
          description: error instanceof Error ? error.message : 'Failed to load revenue and shipping.',
          variant: 'destructive',
        });
      } finally {
        if (!controller.signal.aborted) setRevenueLoading(false);
      }
    };
    loadRevenue();
    return () => controller.abort();
    // Reload the chart when grouping, custom dates, or the dashboard month changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revenueGroupBy, appliedRevenueRange, selectedMonth, data?.filter?.monthKey]);

  if (loading) {
    return (
      <div className='flex min-h-[50vh] items-center justify-center'>
        <div className='text-center'>
          <div
            className='mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-4 border-slate-200 border-t-transparent'
            style={{ borderTopColor: BRAND_WEB }}
          />
          <p className='text-sm text-slate-600'>Loading dashboard…</p>
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className='py-12 text-center text-destructive'>Failed to load dashboard</div>;
  }

  const formatNumber = (amount: number) => amount.toLocaleString('en-IN');

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (!active || !payload?.length) return null;
    return (
      <div className='rounded-lg border border-slate-200 bg-white p-3 shadow-lg'>
        <p className='mb-2 text-xs font-semibold text-slate-500'>{label}</p>
        <p className='text-sm font-semibold text-emerald-600'>Income ₹{formatNumber(payload[0]?.value || 0)}</p>
        <p className='text-sm font-semibold text-amber-600'>Shipping & fees ₹{formatNumber(payload[1]?.value || 0)}</p>
      </div>
    );
  };

  const kpiItems = [
    { label: 'Total orders', stat: data.stats.totalOrders, icon: ShoppingBag, href: ordersHref(selectedMonth) },
    { label: 'Pending', stat: data.stats.pendingOrders, icon: Clock },
    { label: 'Cancelled', stat: data.stats.cancelledOrders, icon: XCircle, href: ordersHref(selectedMonth, 'cancelled') },
    { label: 'Returns', stat: data.stats.returnedItems, icon: RotateCcw },
  ];

  const handleExportPdf = async () => {
    try {
      setExporting(true);
      await exportDashboardToPdf({
        siteLabel,
        monthLabel: monthLabel ?? data.filter?.monthLabel,
        recentOrdersLabel: appliedRecentRange
          ? `${appliedRecentRange.startDate} to ${appliedRecentRange.endDate}`
          : monthLabel ?? data.filter?.monthLabel,
        revenueTitle: `Revenue & shipping (${revenueRangeLabel})`,
        data: data as DashboardPdfData,
      });
      toast({
        title: 'Export complete',
        description: 'Dashboard PDF has been downloaded.',
        variant: 'success',
      });
    } catch (error) {
      console.error('[Dashboard] PDF export failed:', error);
      toast({
        title: 'Export failed',
        description:
          error instanceof Error
            ? error.message
            : 'Could not generate PDF. Run npm install to add jspdf packages.',
        variant: 'destructive',
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className='min-h-full space-y-6 pb-10'>
      <div className='rounded-2xl border border-violet-100 bg-white/95 px-4 py-5 shadow-sm sm:px-6 lg:px-8'>
        <div className='mx-auto flex max-w-[1600px] flex-col gap-4 sm:flex-row sm:items-center sm:justify-between'>
          <div>
            <p className='text-xs font-semibold uppercase tracking-wider' style={{ color: BRAND_MUTED }}>
              Overview
            </p>
            <h1 className='text-2xl font-bold tracking-tight text-slate-900'>{dashboardTitle} 👋</h1>
            <p className='mt-1 text-sm text-slate-500'>Here&apos;s what&apos;s happening across Tryvvo today.</p>
          </div>
          <div className='flex flex-wrap items-center gap-2'>
            <div className='flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-1'>
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-9 px-3 text-sm font-medium text-slate-700'
                onClick={() => setSelectedMonth(currentMonthKey())}>
                This month
              </Button>
              <div className='mx-0.5 hidden h-6 w-px bg-slate-200 sm:block' aria-hidden />
              <div className='flex items-center gap-0.5'>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  className='h-9 w-9 shrink-0 text-slate-600'
                  onClick={() => setSelectedMonth(k => shiftMonthKey(k, -1))}
                  aria-label='Previous month'>
                  <ChevronLeft className='h-4 w-4' />
                </Button>
                <label className='sr-only' htmlFor='dashboard-month'>
                  Month
                </label>
                <input
                  id='dashboard-month'
                  type='month'
                  value={selectedMonth}
                  max={currentMonthKey()}
                  onChange={e => {
                    const v = e.target.value;
                    if (v && v <= currentMonthKey()) setSelectedMonth(v);
                  }}
                  className='h-9 max-w-[11rem] rounded-md border-0 bg-transparent px-2 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#401d5d]/25'
                />
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  className='h-9 w-9 shrink-0 text-slate-600'
                  disabled={!canGoNextMonth}
                  onClick={() => canGoNextMonth && setSelectedMonth(k => shiftMonthKey(k, 1))}
                  aria-label='Next month'>
                  <ChevronRight className='h-4 w-4' />
                </Button>
              </div>
            </div>
            {monthLabel && (
              <p className='w-full text-xs text-slate-500 sm:w-auto sm:pl-1'>
                Analytics for <span className='font-semibold text-slate-700'>{monthLabel}</span>
              </p>
            )}
            <Button
              type='button'
              disabled={exporting}
              onClick={handleExportPdf}
              className='inline-flex items-center gap-2 text-white shadow-sm hover:opacity-95'
              style={{ backgroundColor: BRAND_WEB }}>
              <Download className={`h-4 w-4 ${exporting ? 'animate-pulse' : ''}`} />
              {exporting ? 'Exporting…' : 'Export PDF'}
            </Button>
          </div>
        </div>
      </div>

      <div className='mx-auto max-w-[1600px] space-y-6'>
        {/* KPI */}
        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'>
          {kpiItems.map((item, index) => {
            const card = (
              <Card
                className={`border p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${
                  index % 2 === 0
                    ? 'border-violet-100 bg-violet-50/70'
                    : 'border-emerald-100 bg-emerald-50/70'
                } ${item.href ? 'cursor-pointer' : ''}`}>
                <div className='mb-3 flex items-start justify-between'>
                  <p className='text-sm font-medium text-slate-600'>{item.label}</p>
                  <span className='flex h-9 w-9 items-center justify-center rounded-full bg-white shadow-sm'>
                    <item.icon className={`h-4 w-4 ${index % 2 === 0 ? 'text-violet-700' : 'text-emerald-600'}`} />
                  </span>
                </div>
                <p className='mb-2 text-3xl font-bold tabular-nums text-slate-900'>{item.stat.value}</p>
                <div className='flex items-center gap-1'>
                  {item.stat.trend === 'down' ? (
                    <ArrowDownRight className='h-4 w-4 text-red-500' />
                  ) : (
                    <ArrowUpRight className='h-4 w-4 text-emerald-600' />
                  )}
                  <span
                    className={`text-xs font-semibold ${
                      item.stat.trend === 'down' ? 'text-red-600' : 'text-emerald-600'
                    }`}>
                    {item.stat.change}
                  </span>
                </div>
              </Card>
            );
            return item.href ? (
              <Link
                key={item.label}
                href={item.href}
                aria-label={`View ${item.label.toLowerCase()} for the selected month`}
                className='rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400'>
                {card}
              </Link>
            ) : (
              <div key={item.label}>{card}</div>
            );
          })}
        </div>

        <div className='grid grid-cols-1 gap-6 lg:grid-cols-2'>
          {/* Revenue */}
          <Card className='border border-violet-100 bg-white shadow-sm'>
            <div className='p-6'>
              <div className='mb-4 flex items-center justify-between'>
                <div>
                  <h3 className='text-lg font-bold text-slate-900'>Revenue & shipping</h3>
                  <p className='mt-0.5 text-xs text-slate-500'>{revenueRangeLabel}</p>
                </div>
              </div>
              <div className='mb-4 space-y-3'>
                <div className='flex flex-wrap items-center justify-between gap-4'>
                  <div className='flex gap-6'>
                    <div className='flex items-center gap-2'>
                      <div className='h-3 w-3 rounded-full bg-violet-600' />
                      <span className='text-xs font-medium text-slate-600'>Order value</span>
                    </div>
                    <div className='flex items-center gap-2'>
                      <div className='h-3 w-3 rounded-full bg-amber-400' />
                      <span className='text-xs font-medium text-slate-600'>Shipping / fees</span>
                    </div>
                  </div>
                  <label className='sr-only' htmlFor='revenue-group-by'>Group revenue by</label>
                  <select
                    id='revenue-group-by'
                    value={revenueGroupBy}
                    onChange={event => setRevenueGroupBy(event.target.value as RevenueGroupBy)}
                    className='rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-violet-200'>
                    <option value='daily'>Daily</option>
                    <option value='weekly'>Weekly</option>
                    <option value='monthly'>Monthly</option>
                  </select>
                </div>
                <form
                  noValidate
                  className='flex flex-wrap items-end gap-2'
                  onSubmit={event => {
                    event.preventDefault();
                    if (!revenueStartDate || !revenueEndDate) {
                      setRevenueRangeError('Enter both a start date and an end date.');
                      return;
                    }
                    const parsed = parseRevenueQuery({
                      groupBy: revenueGroupBy,
                      startDate: revenueStartDate,
                      endDate: revenueEndDate,
                      month: selectedMonth,
                    });
                    if ('error' in parsed) {
                      setRevenueRangeError(parsed.error);
                      return;
                    }
                    setRevenueRangeError('');
                    setAppliedRevenueRange({ startDate: revenueStartDate, endDate: revenueEndDate });
                  }}>
                  <div className='space-y-1'>
                    <label htmlFor='revenue-start-date' className='block text-xs font-medium text-slate-600'>Start date</label>
                    <Input
                      id='revenue-start-date'
                      type='date'
                      value={revenueStartDate}
                      required
                      aria-invalid={Boolean(revenueRangeError)}
                      aria-describedby={revenueRangeError ? 'revenue-date-error' : undefined}
                      onChange={event => {
                        setRevenueStartDate(event.target.value);
                        setRevenueRangeError('');
                      }}
                      className='h-9 w-[10.5rem] text-xs'
                    />
                  </div>
                  <div className='space-y-1'>
                    <label htmlFor='revenue-end-date' className='block text-xs font-medium text-slate-600'>End date</label>
                    <Input
                      id='revenue-end-date'
                      type='date'
                      value={revenueEndDate}
                      required
                      aria-invalid={Boolean(revenueRangeError)}
                      aria-describedby={revenueRangeError ? 'revenue-date-error' : undefined}
                      onChange={event => {
                        setRevenueEndDate(event.target.value);
                        setRevenueRangeError('');
                      }}
                      className='h-9 w-[10.5rem] text-xs'
                    />
                  </div>
                  <Button type='submit' variant='outline' size='sm' className='h-9'>
                    Apply dates
                  </Button>
                  {(appliedRevenueRange || revenueStartDate || revenueEndDate || revenueRangeError) && (
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      className='h-9'
                      onClick={() => {
                        setRevenueStartDate('');
                        setRevenueEndDate('');
                        setRevenueRangeError('');
                        setAppliedRevenueRange(null);
                      }}>
                      Clear dates
                    </Button>
                  )}
                </form>
                {revenueRangeError && (
                  <p id='revenue-date-error' role='alert' className='text-xs text-red-600'>{revenueRangeError}</p>
                )}
                {revenueLoading && <p className='text-xs text-slate-500'>Updating chart…</p>}
              </div>
              <ResponsiveContainer width='100%' height={300}>
                <AreaChart data={data.revenueData} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id='colorIncome' x1='0' y1='0' x2='0' y2='1'>
                      <stop offset='5%' stopColor='#7c3aed' stopOpacity={0.42} />
                      <stop offset='95%' stopColor='#7c3aed' stopOpacity={0.04} />
                    </linearGradient>
                    <linearGradient id='colorExpense' x1='0' y1='0' x2='0' y2='1'>
                      <stop offset='5%' stopColor='#f59e0b' stopOpacity={0.4} />
                      <stop offset='95%' stopColor='#f59e0b' stopOpacity={0.05} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray='3 3' stroke='#f1f5f9' vertical={false} />
                  <XAxis dataKey='month' stroke='#94a3b8' style={{ fontSize: 12 }} />
                  <YAxis stroke='#94a3b8' style={{ fontSize: 12 }} />
                  <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(64, 29, 93, 0.04)' }} />
                  <Area
                    type='monotone'
                    dataKey='income'
                    stroke='#7c3aed'
                    fillOpacity={1}
                    fill='url(#colorIncome)'
                    strokeWidth={2}
                    dot={false}
                  />
                  <Area
                    type='monotone'
                    dataKey='expense'
                    stroke='#f59e0b'
                    fillOpacity={1}
                    fill='url(#colorExpense)'
                    strokeWidth={2}
                    dot={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>

          {/* Category mix */}
          <Card className='border border-violet-100 bg-white shadow-sm'>
            <div className='p-6'>
              <div className='mb-4 flex items-center justify-between'>
                <h3 className='text-lg font-bold text-slate-900'>Catalog by category</h3>
                <MoreVertical className='h-4 w-4 text-slate-400' />
              </div>
              <div className='mb-4'>
                <ResponsiveContainer width='100%' height={240}>
                  <PieChart>
                    <Pie
                      data={
                        data.categoryDistribution.length > 0
                          ? data.categoryDistribution
                          : [{ name: 'No data', value: 100, color: '#e2e8f0' }]
                      }
                      cx='45%'
                      cy='50%'
                      innerRadius={55}
                      outerRadius={90}
                      dataKey='value'
                      label={({ value }) => `${value}%`}
                      labelLine={false}>
                      {(data.categoryDistribution.length > 0
                        ? data.categoryDistribution
                        : [{ name: 'No data', value: 100, color: '#e2e8f0' }]
                      ).map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className='grid grid-cols-2 gap-2 text-xs'>
                {data.categoryDistribution.length > 0 ? (
                  data.categoryDistribution.slice(0, 4).map((cat, index) => (
                    <div key={index} className='flex items-center gap-2 rounded-md p-2 hover:bg-slate-50'>
                      <div className='h-2.5 w-2.5 shrink-0 rounded-full' style={{ backgroundColor: cat.color }} />
                      <span className='truncate font-medium text-slate-700'>{cat.name}</span>
                      <span className='ml-auto font-bold text-slate-900'>{cat.value}%</span>
                    </div>
                  ))
                ) : (
                  <div className='col-span-2 py-2 text-center text-xs text-slate-500'>No category data yet</div>
                )}
              </div>
            </div>
          </Card>
        </div>

        <div className='grid grid-cols-1 gap-6 lg:grid-cols-2'>
          {/* Vendors */}
          <Card className='border border-slate-100 bg-white shadow-sm'>
            <div className='p-6'>
              <div className='mb-4 flex items-center gap-2'>
                <Store className='h-5 w-5' style={{ color: BRAND_WEB }} />
                <h3 className='text-base font-bold text-slate-900'>
                  Top vendors{monthLabel ? ` · ${monthLabel}` : ''}
                </h3>
              </div>
              <div className='space-y-3'>
                <div className='grid grid-cols-12 gap-2 border-b border-slate-200 pb-3 text-xs font-semibold text-slate-500'>
                  <p className='col-span-4'>Vendor</p>
                  <p className='col-span-3'>Orders</p>
                  <p className='col-span-3'>MTD revenue</p>
                  <p className='col-span-2 text-right'>Contact</p>
                </div>
                {data.topProducts.length > 0 ? (
                  data.topProducts.map((row, index) => (
                    <div
                      key={index}
                      className='grid grid-cols-12 gap-2 rounded-lg py-2 text-sm transition hover:bg-slate-50'>
                      <div className='col-span-4 font-medium text-slate-900'>{row.supplier}</div>
                      <div className='col-span-3 text-slate-600'>{row.products}</div>
                      <div className='col-span-3 font-medium text-slate-800'>
                        {typeof row.revenue === 'number' && row.revenue > 0
                          ? `₹${formatNumber(Math.round(row.revenue))}`
                          : '—'}
                      </div>
                      <div className='col-span-2 truncate text-right text-xs text-slate-500' title={row.contact}>
                        {row.contact}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className='py-6 text-center text-sm text-slate-500'>No vendor activity in this period</div>
                )}
              </div>
              <div className='mt-4 flex items-center justify-between border-t border-slate-100 pt-4'>
                <Button variant='ghost' size='sm' className='text-slate-600' asChild>
                  <a href='/admin/vendors'>View all vendors</a>
                </Button>
                <div className='flex gap-1'>
                  <button type='button' className='rounded p-1 hover:bg-slate-100'>
                    <ChevronLeft className='h-4 w-4 text-slate-600' />
                  </button>
                  <button type='button' className='rounded p-1 hover:bg-slate-100'>
                    <ChevronRight className='h-4 w-4 text-slate-600' />
                  </button>
                </div>
              </div>
            </div>
          </Card>

          {/* Best sellers */}
          <Card className='border border-slate-100 bg-white shadow-sm'>
            <div className='p-6'>
              <div className='mb-4 flex items-center justify-between'>
                <h3 className='text-base font-bold text-slate-900'>Best selling products</h3>
                <Button variant='link' className='h-auto p-0 text-sm font-medium text-[#401d5d] hover:text-[#401d5d]/90' asChild>
                  <a href='/admin/products'>See catalog →</a>
                </Button>
              </div>
              <div className='space-y-4'>
                <div className='border-b border-slate-200 pb-3'>
                  <div className='grid grid-cols-2 gap-4 text-xs font-semibold text-slate-500'>
                    <span>Product</span>
                    <span className='text-right'>Avg. price</span>
                  </div>
                </div>
                {data.topDeals && data.topDeals.length > 0 ? (
                  data.topDeals.slice(0, 5).map((item: any, index: number) => (
                    <div
                      key={index}
                      className='grid grid-cols-2 gap-4 rounded-lg py-2 transition hover:bg-slate-50'>
                      <div className='flex items-center gap-3'>
                        <span className='text-xl' aria-hidden>
                          {item.icon || '🛍️'}
                        </span>
                        <div>
                          <p className='text-sm font-medium text-slate-900'>{item.name}</p>
                          <p className='text-xs text-slate-500'>
                            {item.sales != null ? `${item.sales} sold` : item.category}
                          </p>
                        </div>
                      </div>
                      <div className='flex items-center justify-end'>
                        <p className='text-sm font-semibold text-slate-900'>{item.price}</p>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className='py-6 text-center text-sm text-slate-500'>No sales data for this period</div>
                )}
              </div>
            </div>
          </Card>
        </div>

        {/* Recent orders */}
        <Card className='border border-slate-100 bg-white shadow-sm'>
          <div className='p-6'>
            <div className='mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between'>
              <div>
                <h3 className='text-base font-bold text-slate-900'>Recent orders</h3>
                <p className='mt-0.5 text-xs text-slate-500'>
                  {appliedRecentRange
                    ? `${appliedRecentRange.startDate} to ${appliedRecentRange.endDate}`
                    : monthLabel}
                </p>
              </div>
              <div className='flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end'>
                <form
                  noValidate
                  className='flex flex-wrap items-end gap-2'
                  onSubmit={event => {
                    event.preventDefault();
                    const range = parseOrderDateRange(recentStartDate, recentEndDate);
                    if ('error' in range) {
                      setRecentRangeError(range.error);
                      return;
                    }
                    setRecentRangeError('');
                    setAppliedRecentRange({ startDate: recentStartDate, endDate: recentEndDate });
                  }}>
                  <div className='space-y-1'>
                    <label htmlFor='recent-orders-start-date' className='block text-xs font-medium text-slate-600'>Start date</label>
                    <Input
                      id='recent-orders-start-date'
                      type='date'
                      value={recentStartDate}
                      required
                      aria-invalid={Boolean(recentRangeError)}
                      aria-describedby={recentRangeError ? 'recent-orders-date-error' : undefined}
                      onChange={event => {
                        setRecentStartDate(event.target.value);
                        setRecentRangeError('');
                      }}
                      className='h-9 w-[10.5rem] text-xs'
                    />
                  </div>
                  <div className='space-y-1'>
                    <label htmlFor='recent-orders-end-date' className='block text-xs font-medium text-slate-600'>End date</label>
                    <Input
                      id='recent-orders-end-date'
                      type='date'
                      value={recentEndDate}
                      required
                      aria-invalid={Boolean(recentRangeError)}
                      aria-describedby={recentRangeError ? 'recent-orders-date-error' : undefined}
                      onChange={event => {
                        setRecentEndDate(event.target.value);
                        setRecentRangeError('');
                      }}
                      className='h-9 w-[10.5rem] text-xs'
                    />
                  </div>
                  <Button type='submit' variant='outline' size='sm' className='h-9'>
                    Apply dates
                  </Button>
                  {(appliedRecentRange || recentStartDate || recentEndDate || recentRangeError) && (
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      className='h-9'
                      onClick={() => {
                        setRecentStartDate('');
                        setRecentEndDate('');
                        setRecentRangeError('');
                        setAppliedRecentRange(null);
                      }}>
                      Clear dates
                    </Button>
                  )}
                </form>
                <Button variant='outline' size='sm' asChild>
                  <a
                    href={
                      appliedRecentRange
                        ? `/admin/orders?startDate=${appliedRecentRange.startDate}&endDate=${appliedRecentRange.endDate}`
                        : ordersHref(selectedMonth)
                    }>
                    Open orders
                  </a>
                </Button>
              </div>
            </div>
            {recentRangeError && (
              <p id='recent-orders-date-error' role='alert' className='mb-4 text-xs text-red-600'>{recentRangeError}</p>
            )}
            {recentOrdersLoading && <p className='mb-4 text-xs text-slate-500'>Updating recent orders…</p>}

            <div className='overflow-x-auto'>
              <table className='min-w-[820px] w-full text-sm'>
                <thead>
                  <tr className='border-b border-slate-200'>
                    <th className='px-4 py-3 text-left text-xs font-semibold text-slate-600'>Order ID</th>
                    <th className='px-4 py-3 text-left text-xs font-semibold text-slate-600'>Date</th>
                    <th className='px-4 py-3 text-left text-xs font-semibold text-slate-600'>Customer</th>
                    <th className='px-4 py-3 text-left text-xs font-semibold text-slate-600'>Product</th>
                    <th className='px-4 py-3 text-left text-xs font-semibold text-slate-600'>Price</th>
                    <th className='px-4 py-3 text-left text-xs font-semibold text-slate-600'>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentOrders.length > 0 ? (
                    data.recentOrders.map((order, index) => (
                      <tr key={`${order.id}-${index}`} className='border-b border-slate-100 transition hover:bg-slate-50/80'>
                        <td className='px-4 py-4 font-medium text-slate-900'>{order.id}</td>
                        <td className='px-4 py-4 text-slate-600'>{order.date || '—'}</td>
                        <td className='px-4 py-4 text-slate-600'>{order.customer}</td>
                        <td className='px-4 py-4 text-slate-600'>{order.product}</td>
                        <td className='px-4 py-4 font-medium text-slate-900'>
                          ₹{order.price.toLocaleString('en-IN')}
                        </td>
                        <td className='px-4 py-4'>
                          {(() => {
                            const displayStatus = order.status === 'completed' ? 'delivered' : order.status;
                            return (
                              <span
                                className={`rounded-full px-3 py-1 text-xs font-semibold ${
                                  displayStatus === 'delivered'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : displayStatus === 'cancelled'
                                      ? 'bg-red-100 text-red-800'
                                      : 'bg-amber-100 text-amber-800'
                                }`}>
                                {displayStatus.charAt(0).toUpperCase() + displayStatus.slice(1)}
                              </span>
                            );
                          })()}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className='py-10 text-center text-slate-500'>
                        {appliedRecentRange ? 'No orders in this date range' : 'No recent orders'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
