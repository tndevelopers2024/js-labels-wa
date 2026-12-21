import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  Ruler,
  Plus,
  Search,
  Edit2,
  Trash2,
  Download,
  FileSpreadsheet,
  Timer,
  RefreshCw
} from 'lucide-react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import { useConfirm } from '../context/ConfirmContext';
import Button from '../components/ui/Button';
import { Skeleton } from '../components/ui/Skeleton';
import ProductDetailsModal from '../components/ProductDetailsModal';
import Products from './Products';
import { formatUps, formatSpacing, formatAcross } from '../components/ProductLayoutFields';
import { exportProductToExcel, exportDimensionProductionToExcel } from '../utils/exportUtils';

const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString('en-IN'));

function Stat({ label, value, hint }) {
  return (
    <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</p>
      <p className="text-2xl font-bold text-slate-900 mt-1">{value}</p>
      {hint && <p className="text-xs text-slate-500 mt-0.5">{hint}</p>}
    </div>
  );
}

export default function ProductDimensionDetails() {
  const { dimensionKey: rawKey } = useParams();
  const dimensionKey = decodeURIComponent(rawKey || '');
  const navigate = useNavigate();
  const location = useLocation();
  const notify = useNotification();
  const confirm = useConfirm();
  const { role, permissions } = useAuth();

  const canManage = role === 'super_admin' || permissions?.products?.includes('create');
  const canEdit = role === 'super_admin' || permissions?.products?.includes('edit');
  const canDelete = role === 'super_admin' || permissions?.products?.includes('delete');

  const [loading, setLoading] = useState(true);
  const [group, setGroup] = useState(null); // { displayDimension, products, ... }
  const [production, setProduction] = useState(null); // forecast payload (optional)
  const [search, setSearch] = useState('');
  const [detailsProduct, setDetailsProduct] = useState(null);
  const [editor, setEditor] = useState(null); // { product } to edit, or { prefill } to add
  const [exportingId, setExportingId] = useState(null);
  const [exportingDim, setExportingDim] = useState(false);

  const load = useCallback(async () => {
    if (!dimensionKey) return;
    try {
      setLoading(true);
      const [dimRes, prodRes] = await Promise.all([
        api.get('/products/unique-dimensions', { params: { search: dimensionKey } }),
        api
          .get('/production/forecast', { params: { dimensionKey, trailingMonths: 2 } })
          .catch(() => null) // production data is optional (permissions / no orders yet)
      ]);
      const found = (dimRes.data?.dimensions || []).find((d) => d.dimensionKey === dimensionKey) || null;
      setGroup(found);
      // Carry over the catalog search (e.g. a plate name) when it matches designs in this size
      const carried = (location.state?.search || '').trim().toLowerCase();
      if (
        carried &&
        (found?.products || []).some((p) =>
          [p.name, p.plateName, p.jobName, p.material].some((v) => (v || '').toLowerCase().includes(carried))
        )
      ) {
        setSearch(location.state.search.trim());
      }
      setProduction(prodRes?.data || null);
    } catch (err) {
      console.error('Error loading dimension:', err);
      notify.error(err.response?.data?.message || 'Failed to load dimension');
    } finally {
      setLoading(false);
    }
  }, [dimensionKey]);

  useEffect(() => {
    load();
  }, [load]);

  // production figures per design name
  const productionByName = useMemo(() => {
    const map = new Map();
    (production?.productVariantsList || []).forEach((v) => map.set((v.productName || '').toLowerCase(), v));
    return map;
  }, [production]);

  const designs = useMemo(() => {
    const list = [...(group?.products || [])].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) =>
      [p.name, p.plateName, p.jobName, p.material, p.colour, p.category].some((v) => (v || '').toLowerCase().includes(q))
    );
  }, [group, search]);

  const handleDelete = async (p) => {
    const ok = await confirm({
      title: 'Move Product to Trash',
      message: `Are you sure you want to delete "${p.name}" (${dimensionKey})? It will be soft-deleted to System Trash.`,
      confirmLabel: 'Move to Trash',
      cancelLabel: 'Cancel',
      variant: 'danger'
    });
    if (!ok) return;
    try {
      await api.delete(`/products/${p._id}`);
      notify.success(`Product "${p.name}" moved to Trash`);
      load();
    } catch (err) {
      notify.error(err.response?.data?.message || 'Failed to delete product');
    }
  };

  const handleExport = async (p) => {
    if (exportingId) return;
    try {
      setExportingId(p._id);
      await exportProductToExcel(p._id, p.name || 'Product', notify);
    } finally {
      setExportingId(null);
    }
  };

  const handleExportProduction = async () => {
    try {
      setExportingDim(true);
      await exportDimensionProductionToExcel({ dimensionKey, trailingMonths: 2, notify });
    } finally {
      setExportingDim(false);
    }
  };

  const handleProductUpdated = (updated) => {
    if (!updated?._id) return;
    setGroup((prev) =>
      prev ? { ...prev, products: prev.products.map((p) => (p._id === updated._id ? { ...p, ...updated } : p)) } : prev
    );
    setDetailsProduct((prev) => (prev?._id === updated._id ? updated : prev));
  };

  const backButton = (
    <button
      type="button"
      onClick={() => navigate('/products')}
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-300 px-3 py-1.5 rounded-xl shadow-2xs cursor-pointer w-fit"
    >
      <ArrowLeft size={14} />
      Back to Products
    </button>
  );

  // Rendered in place so editing never leaves this page
  const editorPopup = editor && (
    <Products
      formOnly={{ ...editor, onClose: () => setEditor(null), onSaved: load }}
    />
  );

  if (loading && !group) {
    return (
      <div className="space-y-5 pb-12">
        <Skeleton className="h-8 w-40 rounded-xl" />
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  if (!group) {
    return (
      <div className="space-y-4 pb-12">
        {backButton}
        <div className="bg-white p-10 rounded-2xl border border-slate-200/80 text-center space-y-1">
          <h3 className="text-base font-bold text-slate-900">Dimension not found</h3>
          <p className="text-xs text-slate-500">No products exist for “{dimensionKey}”.</p>
        </div>
      </div>
    );
  }

  const p0 = group.products[0] || {};
  const hasProduction = !!production && !production.insufficientData;

  return (
    <div className="space-y-5 pb-12">
      {backButton}

      {/* Header */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-2 px-3 py-1.5 bg-slate-900 text-white font-mono font-bold text-base rounded-xl">
            <Ruler size={16} className="text-red-400 stroke-[2.5]" />
            {group.displayDimension}
          </span>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
              {group.productCount} {group.productCount === 1 ? 'design' : 'designs'}
            </h1>
            <p className="text-xs text-slate-500">All designs and production details for this size</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="p-2 text-slate-500 hover:text-slate-800 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl cursor-pointer"
            title="Refresh"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
          <Button
            type="button"
            variant="outline"
            size="md"
            icon={Download}
            loading={exportingDim}
            onClick={handleExportProduction}
            className="text-slate-700 border-slate-300 hover:bg-slate-50"
          >
            Export Production
          </Button>
          {canManage && (
            <Button
              variant="primary"
              size="md"
              icon={Plus}
              onClick={() =>
                setEditor({
                  prefill: {
                    widthMm: String(p0.widthMm || ''),
                    heightMm: String(p0.heightMm || ''),
                    unit: p0.unit || group.unit || 'MM'
                  }
                })
              }
            >
              Add Design
            </Button>
          )}
        </div>
      </div>

      {/* Production summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Stat
          label={`${production?.currentMonth || 'This month'} purchased`}
          value={production ? fmt(production.currentMonthSoldQty || 0) : '—'}
          hint={production ? `${production.currentMonthOrderCount || 0} confirmed orders` : 'No production data'}
        />
        <Stat
          label={`Needed in ${production?.forecastForMonth || 'next month'}`}
          value={hasProduction && production.forecastRangeHigh != null ? `~${fmt(production.forecastRangeHigh)}` : '—'}
          hint={hasProduction ? 'Forecast (upper range)' : 'Not enough history yet'}
        />
        <Stat
          label="Avg. per month"
          value={hasProduction && production.averagePerMonth != null ? fmt(Math.round(production.averagePerMonth)) : '—'}
          hint="Trailing completed months"
        />
        <Stat
          label="Purchasing customers"
          value={production ? fmt(production.totalPurchasingCustomersCount || 0) : '—'}
          hint="Bought this size"
        />
      </div>

      {/* Designs */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-slate-900">Designs</h2>
          <div className="relative w-full sm:w-72">
            <Search size={15} className="text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by design or plate name..."
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 font-medium focus:bg-white focus:border-red-500 focus:ring-1 focus:ring-red-500 transition"
            />
          </div>
        </div>

        {designs.length === 0 ? (
          <p className="p-8 text-center text-xs text-slate-500">No designs match your search.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[1100px]">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-bold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                  <th className="py-3 px-4">Design</th>
                  <th className="py-3 px-4">Plate Name</th>
                  <th className="py-3 px-4">Material &amp; Colour</th>
                  <th className="py-3 px-4 text-center">UPS</th>
                  <th className="py-3 px-4 text-center">Spacing</th>
                  <th className="py-3 px-4 text-center">Across</th>
                  <th className="py-3 px-4 text-right">This month</th>
                  <th className="py-3 px-4 text-right">Next month</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {designs.map((p) => {
                  const prod = productionByName.get((p.name || '').toLowerCase());
                  const inactive = p.status === 'inactive';
                  return (
                    <tr key={p._id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-900 text-sm">
                          {p.name}
                          {inactive && (
                            <span className="ml-2 text-[10px] font-bold text-red-600 bg-red-50 border border-red-200 rounded px-1.5 py-0.5 align-middle">
                              INACTIVE
                            </span>
                          )}
                        </p>
                        <p className="text-slate-500">
                          {p.jobName || '—'}
                          {p.category ? ` · ${p.category}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-800">{p.plateName || '—'}</td>
                      <td className="py-3 px-4 text-slate-700">
                        {p.material || '—'}
                        <span className="block text-slate-500">{p.colour || '—'}</span>
                      </td>
                      <td className="py-3 px-4 text-center font-semibold text-slate-800 whitespace-nowrap">
                        {formatUps(p.ups)}
                      </td>
                      <td className="py-3 px-4 text-center text-slate-700 whitespace-nowrap">
                        {formatSpacing(p.spacing)}
                      </td>
                      <td className="py-3 px-4 text-center font-semibold text-slate-800 whitespace-nowrap">
                        {formatAcross(p.across)}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-slate-800">
                        {prod ? fmt(prod.currentMonthSoldQty || 0) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-slate-800">
                        {prod && prod.forecastRangeHigh != null ? `~${fmt(prod.forecastRangeHigh)}` : '—'}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setDetailsProduct(p)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
                            title="Specifications & job time history"
                          >
                            <Timer size={15} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExport(p)}
                            disabled={exportingId === p._id}
                            className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg cursor-pointer"
                            title="Export to Excel"
                          >
                            <FileSpreadsheet size={15} />
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => setEditor({ product: p })}
                              className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-lg cursor-pointer"
                              title="Edit design"
                            >
                              <Edit2 size={15} />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDelete(p)}
                              className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg cursor-pointer"
                              title="Move to Trash"
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editorPopup}

      <ProductDetailsModal
        isOpen={!!detailsProduct}
        onClose={() => setDetailsProduct(null)}
        product={detailsProduct}
        onUpdateProduct={handleProductUpdated}
      />
    </div>
  );
}
