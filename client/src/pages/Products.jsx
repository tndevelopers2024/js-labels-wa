import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import { useConfirm } from '../context/ConfirmContext';
import {
  Ruler,
  Plus,
  Search,
  Trash2,
  Edit2,
  X,
  Layers,
  Calendar,
  CheckCircle2,
  Clock,
  ArrowDownAZ,
  Briefcase,
  Palette,
  Tag,
  Box,
  Timer,
  FileSpreadsheet,
  Download,
  UploadCloud,
  FileUp,
  AlertCircle,
  ChevronRight
} from 'lucide-react';
import { SkeletonTable } from '../components/ui/Skeleton';
import Button from '../components/ui/Button';
import SelectOrCreate from '../components/ui/SelectOrCreate';
import ProductDetailsModal from '../components/ProductDetailsModal';
import { LayoutFields, formatUps, formatSpacing, formatAcross } from '../components/ProductLayoutFields';

const GROUP_GRID = 'xl:grid-cols-[200px_minmax(0,1fr)_110px_150px_110px_24px]';
const distinct = (list, fn) => [...new Set(list.map(fn))];
import { exportProductToExcel, exportAllProductsToExcel } from '../utils/exportUtils';

// No hardcoded categories/industries — dynamic from database & user entries
const PRESET_CATEGORIES = [];

const PRESET_JOB_NAMES = [
  'Standard Barcode',
  'Direct Thermal Shipping',
  'Glossy Product Label',
  'Pharma Vial Label',
  'Food Grade Packaging',
  'Asset Tracking Tag',
  'Jewellery Tag',
  'Garment Tag',
  'Retail Price Tag'
];

const PRESET_MATERIALS = [
  'Chromo Paper',
  'Direct Thermal (DT)',
  'Thermal Transfer (TT)',
  'Polypropylene (PP)',
  'Polyester (PET)',
  'Vinyl',
  'Foil Paper',
  'Clear Transparent',
  'Silver Metallic'
];

const PRESET_COLOURS = [
  'White',
  'Natural / Clear',
  'Yellow',
  'Red',
  'Blue',
  'Green',
  'Silver',
  'Gold',
  'Multi-color',
  'Fluorescent Orange',
  'Black'
];

const PRESET_USAGE_CYCLES = [
  { value: 15, label: '15 Days (Rapid)' },
  { value: 30, label: '30 Days (Standard)' },
  { value: 45, label: '45 Days (Extended)' },
  { value: 60, label: '60 Days (Bi-monthly)' },
  { value: 90, label: '90 Days (Quarterly)' }
];

/**
 * @param {object} [formOnly] When set, only the Add/Edit Product popup is rendered, so other pages
 * (e.g. the dimension page) can open it in place. { product?, prefill?, onClose, onSaved }
 */
export default function Products({ formOnly = null }) {
  const navigate = useNavigate();
  const { role, permissions } = useAuth();
  const notify = useNotification();
  const confirm = useConfirm();

  // Role permissions check
  const canManage = role === 'super_admin' || permissions?.products?.includes('create');
  const canEdit = role === 'super_admin' || permissions?.products?.includes('edit');
  const canDelete = role === 'super_admin' || permissions?.products?.includes('delete');

  // Products state
  const [products, setProducts] = useState([]); // flat list of every design (derived from groups)
  const [groups, setGroups] = useState([]); // products grouped by dimension
  const [loading, setLoading] = useState(true);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const limit = 20;

  // Custom added options state (persisted in localStorage across sessions)
  const [customJobNames, setCustomJobNames] = useState(() => {
    try {
      const saved = localStorage.getItem('jslabels_custom_job_names');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });

  const [customCategories, setCustomCategories] = useState(() => {
    try {
      const saved = localStorage.getItem('jslabels_custom_categories');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });

  const [customMaterials, setCustomMaterials] = useState(() => {
    try {
      const saved = localStorage.getItem('jslabels_custom_materials');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });

  const [customColours, setCustomColours] = useState(() => {
    try {
      const saved = localStorage.getItem('jslabels_custom_colours');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });

  // Soft-deleted options tracking (persisted in localStorage so deleted options stay removed from future dropdown selections)
  const [deletedCustomOptions, setDeletedCustomOptions] = useState(() => {
    try {
      const saved = localStorage.getItem('jslabels_deleted_custom_product_options');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });

  const isOptionDeleted = (val) => {
    if (!val) return true;
    const str = String(val).trim().toLowerCase();
    return deletedCustomOptions.some((d) => String(d).trim().toLowerCase() === str);
  };

  // Filters state
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [unitFilter, setUnitFilter] = useState('');
  const [sortBy, setSortBy] = useState('alphabetical'); // 'alphabetical' (A–Z) or 'latest'

  // Bulk Export & Import State
  const [isExportingAll, setIsExportingAll] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);

  // Add / Edit Modal State
  const [showModal, setShowModal] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Job Time / Product Details Modal State
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [selectedProductForDetails, setSelectedProductForDetails] = useState(null);
  const [exportingProductId, setExportingProductId] = useState(null);

  // Form State (supports both MM and MTR units)
  const [formData, setFormData] = useState({
    name: '',
    widthMm: '',
    heightMm: '',
    unit: 'MM',
    jobName: '',
    plateName: '',
    category: '',
    material: '',
    colour: '',
    ups: 1,
    spacing: 'without',
    across: 1,
    defaultUsageCycleDays: 30,
    status: 'active'
  });

  // Dynamic deduplicated options lists (all options fully editable and deletable)
  const jobNameOptions = useMemo(() => {
    const map = new Map();
    PRESET_JOB_NAMES.forEach((j) => {
      if (!isOptionDeleted(j)) map.set(j.toLowerCase(), j);
    });
    customJobNames.forEach((j) => {
      if (!isOptionDeleted(j)) map.set(j.toLowerCase(), j);
    });
    products.forEach((p) => {
      if (p.jobName && p.jobName.trim() && !isOptionDeleted(p.jobName)) {
        map.set(p.jobName.trim().toLowerCase(), p.jobName.trim());
      }
    });
    return Array.from(map.values());
  }, [products, customJobNames, deletedCustomOptions]);

  const categoryOptions = useMemo(() => {
    const map = new Map();
    PRESET_CATEGORIES.forEach((c) => {
      if (!isOptionDeleted(c)) map.set(c.toLowerCase(), c);
    });
    customCategories.forEach((c) => {
      if (!isOptionDeleted(c)) map.set(c.toLowerCase(), c);
    });
    products.forEach((p) => {
      if (p.category && p.category.trim() && !isOptionDeleted(p.category)) {
        map.set(p.category.trim().toLowerCase(), p.category.trim());
      }
    });
    return Array.from(map.values());
  }, [products, customCategories, deletedCustomOptions]);

  const materialOptions = useMemo(() => {
    const map = new Map();
    PRESET_MATERIALS.forEach((m) => {
      if (!isOptionDeleted(m)) map.set(m.toLowerCase(), m);
    });
    customMaterials.forEach((m) => {
      if (!isOptionDeleted(m)) map.set(m.toLowerCase(), m);
    });
    products.forEach((p) => {
      if (p.material && p.material.trim() && !isOptionDeleted(p.material)) {
        map.set(p.material.trim().toLowerCase(), p.material.trim());
      }
    });
    return Array.from(map.values());
  }, [products, customMaterials, deletedCustomOptions]);

  const colourOptions = useMemo(() => {
    const map = new Map();
    PRESET_COLOURS.forEach((c) => {
      if (!isOptionDeleted(c)) map.set(c.toLowerCase(), c);
    });
    customColours.forEach((c) => {
      if (!isOptionDeleted(c)) map.set(c.toLowerCase(), c);
    });
    products.forEach((p) => {
      if (p.colour && p.colour.trim() && !isOptionDeleted(p.colour)) {
        map.set(p.colour.trim().toLowerCase(), p.colour.trim());
      }
    });
    return Array.from(map.values());
  }, [products, customColours, deletedCustomOptions]);

  // Handle creating a new option in any dropdown
  const handleCreateOption = (fieldKey, newOption) => {
    const clean = String(newOption).trim();
    if (!clean) return;

    // Un-delete if it was previously marked as deleted
    setDeletedCustomOptions((prev) => {
      const updated = prev.filter((d) => String(d).toLowerCase() !== clean.toLowerCase());
      try {
        localStorage.setItem('jslabels_deleted_custom_product_options', JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });

    const addCustom = (setter, storageKey) => {
      setter((prev) => {
        if (prev.some((x) => String(x).toLowerCase() === clean.toLowerCase())) return prev;
        const updated = [...prev, clean];
        try {
          localStorage.setItem(storageKey, JSON.stringify(updated));
        } catch (e) {}
        return updated;
      });
    };

    if (fieldKey === 'jobName') addCustom(setCustomJobNames, 'jslabels_custom_job_names');
    else if (fieldKey === 'category') addCustom(setCustomCategories, 'jslabels_custom_categories');
    else if (fieldKey === 'material') addCustom(setCustomMaterials, 'jslabels_custom_materials');
    else if (fieldKey === 'colour') addCustom(setCustomColours, 'jslabels_custom_colours');
  };

  // Handle editing/renaming an existing option in any dropdown
  const handleEditOption = (fieldKey, oldValue, newValue) => {
    if (!newValue || !newValue.trim() || oldValue === newValue) return;
    const cleanOld = String(oldValue).trim();
    const cleanNew = String(newValue).trim();

    // 1. Mark oldValue as deleted so it no longer appears in dropdowns
    setDeletedCustomOptions((prev) => {
      const updated = Array.from(new Set([...prev, cleanOld]));
      try {
        localStorage.setItem('jslabels_deleted_custom_product_options', JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });

    // 2. Un-delete cleanNew if it was deleted
    setDeletedCustomOptions((prev) => {
      const updated = prev.filter((d) => String(d).toLowerCase() !== cleanNew.toLowerCase());
      try {
        localStorage.setItem('jslabels_deleted_custom_product_options', JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });

    // 3. Update the custom list in state & localStorage
    const updateCustomList = (setter, storageKey) => {
      setter((prev) => {
        const filtered = prev.filter((item) => String(item).toLowerCase() !== cleanOld.toLowerCase());
        if (!filtered.some((item) => String(item).toLowerCase() === cleanNew.toLowerCase())) {
          filtered.push(cleanNew);
        }
        try {
          localStorage.setItem(storageKey, JSON.stringify(filtered));
        } catch (e) {}
        return filtered;
      });
    };

    if (fieldKey === 'jobName') {
      updateCustomList(setCustomJobNames, 'jslabels_custom_job_names');
      if (String(formData.jobName).toLowerCase() === cleanOld.toLowerCase()) {
        setFormData((prev) => ({ ...prev, jobName: cleanNew }));
      }
    } else if (fieldKey === 'category') {
      updateCustomList(setCustomCategories, 'jslabels_custom_categories');
      if (String(formData.category).toLowerCase() === cleanOld.toLowerCase()) {
        setFormData((prev) => ({ ...prev, category: cleanNew }));
      }
    } else if (fieldKey === 'material') {
      updateCustomList(setCustomMaterials, 'jslabels_custom_materials');
      if (String(formData.material).toLowerCase() === cleanOld.toLowerCase()) {
        setFormData((prev) => ({ ...prev, material: cleanNew }));
      }
    } else if (fieldKey === 'colour') {
      updateCustomList(setCustomColours, 'jslabels_custom_colours');
      if (String(formData.colour).toLowerCase() === cleanOld.toLowerCase()) {
        setFormData((prev) => ({ ...prev, colour: cleanNew }));
      }
    }

    notify.success(`Option updated to "${cleanNew}"`);
  };

  // Handle deleting an option with confirmation dialog
  const handleDeleteOption = async (fieldKey, optionValue) => {
    const cleanVal = String(optionValue).trim();
    const isConfirmed = await confirm({
      title: 'Delete this option?',
      message: `Are you sure you want to remove "${cleanVal}" from future selections?`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      variant: 'danger'
    });

    if (!isConfirmed) return;

    setDeletedCustomOptions((prev) => {
      const updated = Array.from(new Set([...prev, cleanVal]));
      try {
        localStorage.setItem('jslabels_deleted_custom_product_options', JSON.stringify(updated));
      } catch (e) {
        console.error('Error saving deleted option to storage:', e);
      }
      return updated;
    });

    const removeCustom = (setter, storageKey) => {
      setter((prev) => {
        const filtered = prev.filter((item) => String(item).toLowerCase() !== cleanVal.toLowerCase());
        try {
          localStorage.setItem(storageKey, JSON.stringify(filtered));
        } catch (e) {}
        return filtered;
      });
    };

    if (fieldKey === 'jobName') {
      removeCustom(setCustomJobNames, 'jslabels_custom_job_names');
      if (String(formData.jobName).toLowerCase() === cleanVal.toLowerCase()) {
        setFormData((prev) => ({ ...prev, jobName: '' }));
      }
    } else if (fieldKey === 'category') {
      removeCustom(setCustomCategories, 'jslabels_custom_categories');
      if (String(formData.category).toLowerCase() === cleanVal.toLowerCase()) {
        setFormData((prev) => ({ ...prev, category: '' }));
      }
    } else if (fieldKey === 'material') {
      removeCustom(setCustomMaterials, 'jslabels_custom_materials');
      if (String(formData.material).toLowerCase() === cleanVal.toLowerCase()) {
        setFormData((prev) => ({ ...prev, material: '' }));
      }
    } else if (fieldKey === 'colour') {
      removeCustom(setCustomColours, 'jslabels_custom_colours');
      if (String(formData.colour).toLowerCase() === cleanVal.toLowerCase()) {
        setFormData((prev) => ({ ...prev, colour: '' }));
      }
    }

    notify.success(`Option "${cleanVal}" removed from future selections`);
  };

  // Fetch products
  const fetchProducts = async () => {
    try {
      setLoading(true);
      // Products are grouped by dimension on the server (one row per size)
      const params = {
        sortBy: sortBy === 'latest' ? 'latest' : 'dim_asc'
      };

      if (search && search.trim()) params.search = search.trim();
      if (categoryFilter) params.industry = categoryFilter;
      if (statusFilter) params.status = statusFilter;
      if (unitFilter) params.unit = unitFilter;

      const res = await api.get('/products/unique-dimensions', { params });
      const dims = Array.isArray(res.data?.dimensions) ? res.data.dimensions : [];

      setGroups(dims);
      setProducts(dims.flatMap((d) => d.products || []));
      setTotalCount(res.data?.totalProducts || 0);
      setTotalPages(1);
    } catch (err) {
      console.error('Error fetching products:', err);
      notify.error(err.response?.data?.message || 'Failed to fetch products');
      setProducts([]);
      setGroups([]);
    } finally {
      setLoading(false);
    }
  };

  // Debounced search / filter trigger
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchProducts();
    }, 250);
    return () => clearTimeout(timer);
  }, [search, categoryFilter, statusFilter, unitFilter, sortBy, page]);

  // Reset page to 1 when filters change
  const handleFilterChange = (setter, val) => {
    setter(val);
    setPage(1);
  };

  // Displayed products list
  const displayedProducts = products;

  // Modal open handlers
  const handleOpenAdd = () => {
    setIsEditing(false);
    setEditingId(null);
    setFormData({
      name: '',
      widthMm: '',
      heightMm: '',
      unit: 'MM',
      jobName: '',
      plateName: '',
      category: '',
      material: '',
      colour: '',
      ups: 1,
      spacing: 'without',
      across: 1,
      defaultUsageCycleDays: 30,
      status: 'active'
    });
    setShowModal(true);
  };

  const handleOpenEdit = (product) => {
    setIsEditing(true);
    setEditingId(product._id);

    setFormData({
      name: product.name || '',
      widthMm: product.widthMm != null ? String(product.widthMm) : '',
      heightMm: product.heightMm != null ? String(product.heightMm) : '',
      unit: product.unit || 'MM',
      jobName: product.jobName || '',
      plateName: product.plateName || '',
      category: product.category || '',
      material: product.material || '',
      colour: product.colour || '',
      ups: product.ups || 1,
      spacing: product.spacing === 'with' ? 'with' : 'without',
      across: product.across || 1,
      defaultUsageCycleDays: product.defaultUsageCycleDays || 30,
      status: product.status || 'active'
    });
    setShowModal(true);
  };

  // Open Product Details & Job Time Management Modal
  const handleOpenDetails = (product) => {
    setSelectedProductForDetails(product);
    setShowDetailsModal(true);
  };

  // Handle live update of product after job times modification
  const handleProductUpdated = (updatedProduct) => {
    if (!updatedProduct || !updatedProduct._id) return;
    setProducts((prev) =>
      prev.map((p) => (p._id === updatedProduct._id ? { ...p, ...updatedProduct } : p))
    );
    if (selectedProductForDetails?._id === updatedProduct._id) {
      setSelectedProductForDetails(updatedProduct);
    }
  };

  // Handle Export Single Product Details to Excel
  const handleExportProduct = async (product) => {
    if (!product || !product._id) return;
    if (exportingProductId === product._id) return;

    try {
      setExportingProductId(product._id);
      await exportProductToExcel(product._id, product.name || 'Product', notify);
    } catch (err) {
      // notification handled inside exportProductToExcel
    } finally {
      setExportingProductId(null);
    }
  };

  // Handle Export All Products to Excel
  const handleExportAllProducts = async () => {
    if (isExportingAll) return;
    try {
      setIsExportingAll(true);
      await exportAllProductsToExcel({
        search,
        category: categoryFilter,
        status: statusFilter,
        unit: unitFilter,
        notify
      });
    } catch (err) {
      // notification handled inside exportAllProductsToExcel
    } finally {
      setIsExportingAll(false);
    }
  };

  // Handle Import Products from Excel
  const handleImportSubmit = async (e) => {
    e?.preventDefault();
    if (!importFile) {
      notify.error('Please select an Excel file (.xlsx or .xls) to import');
      return;
    }

    try {
      setIsImporting(true);
      setImportResult(null);

      const form = new FormData();
      form.append('file', importFile);

      const res = await api.post('/products/import-excel', form, {
        headers: {
          'Content-Type': 'multipart/form-data'
        }
      });

      setImportResult(res.data);
      notify.success(res.data?.message || 'Products imported successfully!');
      fetchProducts();
    } catch (err) {
      console.error('Import failed:', err);
      const msg = err.response?.data?.message || 'Failed to import products from Excel file';
      notify.error(msg);
    } finally {
      setIsImporting(false);
    }
  };

  // Handle custom cycle creation helper
  const handleCustomUsageCycleCreate = (rawInput) => {
    const parsedNumber = parseInt(String(rawInput).replace(/\D/g, ''), 10);
    if (!isNaN(parsedNumber) && parsedNumber > 0) {
      const newOption = {
        value: parsedNumber,
        label: `${parsedNumber} Days`
      };
      setCustomUsageCycles((prev) => [...prev, newOption]);
      setFormData((prev) => ({ ...prev, defaultUsageCycleDays: parsedNumber }));
    } else {
      notify.error('Please enter a valid numeric number of days');
    }
  };

  // Form submit handler
  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!formData.name.trim()) {
      notify.error('Product Friendly Name is required');
      return;
    }

    const width = formData.widthMm !== '' ? parseFloat(formData.widthMm) : 0;
    if (isNaN(width) || width < 0) {
      notify.error(`Please enter a valid non-negative width in ${formData.unit || 'MM'}`);
      return;
    }

    const height = formData.heightMm !== '' ? parseFloat(formData.heightMm) : 0;
    if (isNaN(height) || height < 0) {
      notify.error(`Please enter a valid non-negative height in ${formData.unit || 'MM'}`);
      return;
    }

    const payload = {
      name: formData.name.trim(),
      widthMm: width,
      heightMm: height,
      unit: (formData.unit || 'MM').toUpperCase(),
      jobName: formData.jobName ? formData.jobName.trim() : '',
      plateName: (formData.plateName || '').trim(),
      category: formData.category ? formData.category.trim() : 'General',
      material: formData.material ? formData.material.trim() : '',
      colour: formData.colour ? formData.colour.trim() : '',
      ups: Number(formData.ups) || 1,
      spacing: formData.spacing === 'with' ? 'with' : 'without',
      across: Number(formData.across) || 1,
      defaultUsageCycleDays: Number(formData.defaultUsageCycleDays) || 30,
      status: formData.status || 'active'
    };

    try {
      setIsSubmitting(true);
      if (isEditing) {
        await api.patch(`/products/${editingId}`, payload);
        notify.success('Product updated successfully');
      } else {
        await api.post('/products', payload);
        notify.success('Product added successfully');
      }

      // Add custom values into session lists if they don't already exist
      if (payload.jobName && !customJobNames.includes(payload.jobName)) {
        setCustomJobNames((prev) => [...prev, payload.jobName]);
      }
      if (payload.category && !customCategories.includes(payload.category)) {
        setCustomCategories((prev) => [...prev, payload.category]);
      }
      if (payload.material && !customMaterials.includes(payload.material)) {
        setCustomMaterials((prev) => [...prev, payload.material]);
      }
      if (payload.colour && !customColours.includes(payload.colour)) {
        setCustomColours((prev) => [...prev, payload.colour]);
      }

      setShowModal(false);
      if (formOnly) formOnly.onSaved?.();
      else fetchProducts();
    } catch (err) {
      console.error('Error saving product:', err);
      notify.error(err.response?.data?.message || 'Failed to save product');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Delete product handler
  const handleDelete = async (product) => {
    const isConfirmed = await confirm({
      title: 'Move Product to Trash',
      message: `Are you sure you want to delete "${product.name}" (${
        product.dimensionKey || `${product.widthMm}x${product.heightMm}`
      })? It will be soft-deleted to System Trash.`,
      confirmLabel: 'Move to Trash',
      cancelLabel: 'Cancel',
      variant: 'danger'
    });

    if (!isConfirmed) return;

    try {
      await api.delete(`/products/${product._id}`);
      notify.success(`Product "${product.name}" moved to Trash`);
      fetchProducts();
    } catch (err) {
      console.error('Error deleting product:', err);
      notify.error(err.response?.data?.message || 'Failed to delete product');
    }
  };

  // Quick stats calculation
  const stats = useMemo(() => {
    const activeCount = products.filter((p) => p.status === 'active').length;
    const mmCount = products.filter((p) => (p.unit || 'MM').toUpperCase() === 'MM').length;
    const mtrCount = products.filter((p) => (p.unit || 'MM').toUpperCase() === 'MTR').length;
    const uniqueDims = groups.length;
    return { activeCount, mmCount, mtrCount, uniqueDims };
  }, [products, groups]);

  // Preview dimension computed live
  const previewDimKey = useMemo(() => {
    const w = formData.widthMm ? String(formData.widthMm).trim() : '';
    const h = formData.heightMm ? String(formData.heightMm).trim() : '';
    const u = (formData.unit || 'MM').toUpperCase();
    if (w && h) {
      return u === 'MTR' ? `${w}x${h} MTR` : `${w}x${h}`;
    }
    return '';
  }, [formData.widthMm, formData.heightMm, formData.unit]);

  // Form-only mode: open on mount, tell the host page when the popup closes
  const formOpenedRef = useRef(false);
  useEffect(() => {
    if (!formOnly) return;
    if (formOnly.product) {
      handleOpenEdit(formOnly.product);
    } else {
      handleOpenAdd();
      if (formOnly.prefill) setFormData((prev) => ({ ...prev, ...formOnly.prefill }));
    }
  }, []);
  useEffect(() => {
    if (!formOnly) return;
    if (showModal) {
      formOpenedRef.current = true;
    } else if (formOpenedRef.current) {
      formOpenedRef.current = false;
      formOnly.onClose?.();
    }
  }, [showModal]);

  const formModal = showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white w-full max-w-xl rounded-2xl shadow-2xl border border-slate-200 animate-scale-up my-8 relative">
            {/* Modal Header */}
            <div className="px-6 py-4.5 bg-slate-50 border-b border-slate-200 rounded-t-2xl flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-red-50 text-red-600 rounded-xl">
                  <Ruler size={18} className="stroke-[2.5]" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    {isEditing ? 'Edit Product' : 'Add New Product'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {isEditing
                      ? 'Update label dimensions, material, and job specifications'
                      : 'Create a dimension-based label specification'}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setShowModal(false)}
                className="text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X size={18} />
              </Button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleSubmit} className="p-6 space-y-4 rounded-b-2xl">
              {/* Row 1: Product Friendly Name */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Product Friendly Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder='e.g. "4x45 Standard Label" or "10x15 Barcode Label"'
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-900 font-medium focus:bg-white focus:border-red-500 focus:ring-1 focus:ring-red-500 transition"
                />
              </div>

              {/* Row 2: Size Unit Selection */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Size Unit <span className="text-red-500">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, unit: 'MM' })}
                    className={`py-2 px-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                      (formData.unit || 'MM') === 'MM'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-800 shadow-2xs'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                    MM (Millimeters)
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, unit: 'MTR' })}
                    className={`py-2 px-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                      formData.unit === 'MTR'
                        ? 'bg-blue-50 border-blue-500 text-blue-800 shadow-2xs'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                    MTR (Meters - Ribbon / Rolls)
                  </button>
                </div>
              </div>

              {/* Row 3: Width & Height */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Width ({formData.unit || 'MM'})
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="e.g. 100"
                    value={formData.widthMm}
                    onChange={(e) => setFormData({ ...formData, widthMm: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-900 font-medium focus:bg-white focus:border-red-500 focus:ring-1 focus:ring-red-500 transition font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Height / Length ({formData.unit || 'MM'})
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder={formData.unit === 'MTR' ? 'e.g. 300' : 'e.g. 75'}
                    value={formData.heightMm}
                    onChange={(e) => setFormData({ ...formData, heightMm: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-900 font-medium focus:bg-white focus:border-red-500 focus:ring-1 focus:ring-red-500 transition font-mono"
                  />
                </div>
              </div>

              {/* Live Dimension Key Preview */}
              {previewDimKey && (
                <div className="p-3 rounded-xl bg-slate-900 text-white flex items-center justify-between border border-slate-800">
                  <div className="flex items-center gap-2">
                    <Ruler size={16} className="text-red-400 stroke-[2.5]" />
                    <span className="text-xs text-slate-300">Generated Dimension Key:</span>
                  </div>
                  <span className="font-mono font-bold text-xs sm:text-sm text-red-400 bg-slate-800 px-2.5 py-0.5 rounded-lg">
                    {previewDimKey}
                  </span>
                </div>
              )}

              {/* Plate Name */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">Plate Name</label>
                <input
                  type="text"
                  value={formData.plateName}
                  onChange={(e) => setFormData({ ...formData, plateName: e.target.value })}
                  placeholder="e.g. PL-1024"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-900 font-medium focus:bg-white focus:border-red-500 focus:ring-1 focus:ring-red-500 transition"
                />
              </div>

              {/* UPS / Spacing / Across */}
              <LayoutFields
                value={{ ups: formData.ups, spacing: formData.spacing, across: formData.across }}
                onChange={(layout) => setFormData((prev) => ({ ...prev, ...layout }))}
              />

              {/* Row 3: Label Name & Category */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <SelectOrCreate
                  label="Label Name"
                  required
                  placeholder="Select Label Name..."
                  value={formData.jobName}
                  onChange={(val) => setFormData({ ...formData, jobName: val })}
                  options={jobNameOptions}
                  onCreateOption={(newJob) => handleCreateOption('jobName', newJob)}
                  onEditOption={(oldVal, newVal) => handleEditOption('jobName', oldVal, newVal)}
                  onDeleteOption={(optVal) => handleDeleteOption('jobName', optVal)}
                  icon={Briefcase}
                  createPrompt="Add"
                />

                <SelectOrCreate
                  label="Industry"
                  placeholder="Select Industry..."
                  value={formData.category}
                  onChange={(val) => setFormData({ ...formData, category: val })}
                  options={categoryOptions}
                  onCreateOption={(newCat) => handleCreateOption('category', newCat)}
                  onEditOption={(oldVal, newVal) => handleEditOption('category', oldVal, newVal)}
                  onDeleteOption={(optVal) => handleDeleteOption('category', optVal)}
                  icon={Tag}
                  createPrompt="Add custom industry"
                />
              </div>

              {/* Row 4: Material & Colour */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <SelectOrCreate
                  label="Material"
                  required
                  placeholder="Select Material..."
                  value={formData.material}
                  onChange={(val) => setFormData({ ...formData, material: val })}
                  options={materialOptions}
                  onCreateOption={(newMat) => handleCreateOption('material', newMat)}
                  onEditOption={(oldVal, newVal) => handleEditOption('material', oldVal, newVal)}
                  onDeleteOption={(optVal) => handleDeleteOption('material', optVal)}
                  icon={Box}
                  createPrompt="Add"
                />

                <SelectOrCreate
                  label="Colour"
                  required
                  placeholder="Select Colour..."
                  value={formData.colour}
                  onChange={(val) => setFormData({ ...formData, colour: val })}
                  options={colourOptions}
                  onCreateOption={(newCol) => handleCreateOption('colour', newCol)}
                  onEditOption={(oldVal, newVal) => handleEditOption('colour', oldVal, newVal)}
                  onDeleteOption={(optVal) => handleDeleteOption('colour', optVal)}
                  icon={Palette}
                  createPrompt="Add"
                />
              </div>

              {/* Modal Actions */}
              <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-2.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="md"
                  onClick={() => setShowModal(false)}
                  disabled={isSubmitting}
                  className="text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={isSubmitting}
                >
                  {isEditing ? 'Save Changes' : 'Create Product'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      );

  if (formOnly) return formModal || null;

  return (
    <div className="space-y-6 pb-12">
      {/* Page Header */}
      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/80 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-red-50 text-red-600 rounded-xl">
              <Ruler size={22} className="stroke-[2.2]" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                Products Catalog
              </h1>
              <p className="text-slate-500 text-xs sm:text-sm">
                Dimension-based label catalog with auto-computed dimension keys, job specifications, and usage cycles
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            size="md"
            icon={Download}
            loading={isExportingAll}
            onClick={handleExportAllProducts}
            className="text-slate-700 hover:text-slate-900 border-slate-300 hover:bg-slate-50"
            title="Export Products Catalog to Excel (.xlsx)"
          >
            Export Products
          </Button>

          {canManage && (
            <Button
              type="button"
              variant="outline"
              size="md"
              icon={UploadCloud}
              onClick={() => {
                setImportFile(null);
                setImportResult(null);
                setShowImportModal(true);
              }}
              className="text-slate-700 hover:text-slate-900 border-slate-300 hover:bg-slate-50"
              title="Import Products from Excel (.xlsx)"
            >
              Import Products
            </Button>
          )}

          {canManage && (
            <Button
              variant="primary"
              size="md"
              icon={Plus}
              onClick={handleOpenAdd}
            >
              Add Product
            </Button>
          )}
        </div>
      </div>

      {/* Stats Summary Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        {/* Total Listed */}
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Total Listed
            </p>
            <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-0.5">{totalCount}</p>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-100 text-slate-700">
            <Layers size={18} />
          </div>
        </div>

        {/* Unique Dimensions - Clickable */}
        <div
          onClick={() => navigate('/products/dimensions')}
          className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs hover:border-indigo-400 hover:shadow-md transition-all cursor-pointer group flex items-center justify-between active:scale-[0.99]"
          title="Click to view all unique dimensions and specifications"
        >
          <div>
            <div className="flex items-center gap-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 group-hover:text-indigo-600 transition">
                Unique Dimensions
              </p>
              <span className="text-[10px] text-indigo-500 font-bold opacity-0 group-hover:opacity-100 transition flex items-center">
                Explore &rarr;
              </span>
            </div>
            <p className="text-xl sm:text-2xl font-bold text-indigo-600 mt-0.5 flex items-center gap-2">
              <span>{stats.uniqueDims}</span>
              <span className="text-xs font-normal text-slate-400 font-sans">sizes</span>
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-indigo-50 text-indigo-600 group-hover:bg-indigo-600 group-hover:text-white transition-all shadow-2xs">
            <Ruler size={18} />
          </div>
        </div>

        {/* Industries - Clickable */}
        <div
          onClick={() => navigate('/products/industries')}
          className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs hover:border-amber-400 hover:shadow-md transition-all cursor-pointer group flex items-center justify-between active:scale-[0.99]"
          title="Click to view all industries and market segments"
        >
          <div>
            <div className="flex items-center gap-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 group-hover:text-amber-600 transition">
                Industries
              </p>
              <span className="text-[10px] text-amber-500 font-bold opacity-0 group-hover:opacity-100 transition flex items-center">
                Explore &rarr;
              </span>
            </div>
            <p className="text-xl sm:text-2xl font-bold text-amber-600 mt-0.5 flex items-center gap-2">
              <span>{categoryOptions.length}</span>
              <span className="text-xs font-normal text-slate-400 font-sans">sectors</span>
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-amber-50 text-amber-600 group-hover:bg-amber-600 group-hover:text-white transition-all shadow-2xs">
            <Tag size={18} />
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs space-y-3">
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
          {/* Search Input */}
          <div className="relative flex-1">
            <Search size={16} className="text-slate-400 absolute left-3.5 top-3" />
            <input
              type="text"
              value={search}
              onChange={(e) => handleFilterChange(setSearch, e.target.value)}
              placeholder="Search by dimension (e.g. 50x25), product, plate name, label name, or material..."
              className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 placeholder:text-slate-400 font-medium focus:bg-white focus:border-red-500 focus:ring-1 focus:ring-red-500 transition"
            />
            {search && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => handleFilterChange(setSearch, '')}
                className="absolute right-2 top-2 text-slate-400 hover:text-slate-600"
              >
                <X size={16} />
              </Button>
            )}
          </div>

          {/* Quick Dropdown Filters */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Industry Filter */}
            <select
              value={categoryFilter}
              onChange={(e) => handleFilterChange(setCategoryFilter, e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 font-medium focus:bg-white focus:border-red-500 transition cursor-pointer"
            >
              <option value="">All Industries</option>
              {categoryOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            {/* Unit Filter */}
            <select
              value={unitFilter}
              onChange={(e) => handleFilterChange(setUnitFilter, e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 font-medium focus:bg-white focus:border-red-500 transition cursor-pointer"
            >
              <option value="">All Units</option>
              <option value="MM">MM (Millimeter)</option>
              <option value="MTR">MTR (Meter)</option>
            </select>

            {/* Sorting Switcher Toggle */}
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setPage(1);
                  setSortBy('alphabetical');
                }}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  sortBy === 'alphabetical'
                    ? 'bg-white text-blue-700 shadow-2xs font-bold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Sort sizes from smallest to largest"
              >
                <ArrowDownAZ size={14} className={sortBy === 'alphabetical' ? 'text-blue-600' : 'text-slate-400'} />
                <span>By Size</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPage(1);
                  setSortBy('latest');
                }}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  sortBy === 'latest'
                    ? 'bg-white text-amber-700 shadow-2xs font-bold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Sort by latest updated or modified records first"
              >
                <Clock size={14} className={sortBy === 'latest' ? 'text-amber-600' : 'text-slate-400'} />
                <span>Latest Changes</span>
              </button>
            </div>

            {(search || categoryFilter || unitFilter || sortBy !== 'alphabetical') && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                icon={X}
                onClick={() => {
                  setSearch('');
                  setCategoryFilter('');
                  setStatusFilter('');
                  setUnitFilter('');
                  setSortBy('alphabetical');
                  setPage(1);
                }}
                className="text-red-600 hover:bg-red-50 border-red-200"
              >
                Clear Filters
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      {loading ? (
        <SkeletonTable rows={6} cols={6} />
      ) : displayedProducts.length === 0 ? (
        <div className="bg-white p-12 rounded-2xl border border-slate-200/80 text-center space-y-4 shadow-2xs">
          <div className="w-14 h-14 bg-slate-100 rounded-2xl flex items-center justify-center mx-auto text-slate-400">
            <Ruler size={28} />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h3 className="text-base font-bold text-slate-900">No Products Found</h3>
            <p className="text-xs text-slate-500 font-normal">
              {search || categoryFilter || unitFilter
                ? 'Try adjusting your search criteria or clearing active filters.'
                : 'No label products have been added yet.'}
            </p>
          </div>
          {canManage && (
            <Button
              variant="primary"
              size="sm"
              icon={Plus}
              onClick={handleOpenAdd}
            >
              Add First Product
            </Button>
          )}
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
          <div className={`hidden xl:grid ${GROUP_GRID} gap-4 px-5 py-3 bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-bold uppercase tracking-wider text-slate-500`}>
            <span>Dimension</span>
            <span>Designs</span>
            <span className="text-center">UPS</span>
            <span className="text-center">Spacing</span>
            <span className="text-center">Across</span>
            <span />
          </div>

          <div className="divide-y divide-slate-100">
            {groups.map((g) => {
              const names = [...new Set(g.products.map((p) => p.name).filter(Boolean))];
              const plates = [...new Set(g.products.map((p) => p.plateName).filter(Boolean))];
              const upsList = distinct(g.products, (p) => formatUps(p.ups));
              const spacingList = distinct(g.products, (p) => formatSpacing(p.spacing));
              const acrossList = distinct(g.products, (p) => formatAcross(p.across));
              return (
                <button
                  key={`${g.dimensionKey}-${g.unit}`}
                  type="button"
                  onClick={() => navigate(`/products/dimension/${encodeURIComponent(g.dimensionKey)}`, { state: { search } })}
                  className={`w-full text-left px-4 sm:px-5 py-3.5 grid grid-cols-1 ${GROUP_GRID} gap-2 xl:gap-4 items-center hover:bg-slate-50 transition-colors cursor-pointer group`}
                  title="Open all designs and production details for this size"
                >
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-900 text-white font-mono font-bold text-xs rounded-lg border border-slate-800 w-fit">
                    <Ruler size={13} className="text-red-400 stroke-[2.5]" />
                    {g.displayDimension}
                  </span>

                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">
                      {g.productCount} {g.productCount === 1 ? 'design' : 'designs'}
                    </span>
                    <span className="block text-xs text-slate-500 truncate">
                      {names.slice(0, 3).join(', ')}
                      {names.length > 3 ? ` +${names.length - 3} more` : ''}
                    </span>
                    {plates.length > 0 && (
                      <span className="block text-xs text-slate-500 truncate">
                        Plate: {plates.slice(0, 3).join(', ')}
                        {plates.length > 3 ? ` +${plates.length - 3} more` : ''}
                      </span>
                    )}
                  </span>

                  <span className="flex flex-wrap xl:justify-center gap-1.5 text-xs font-semibold text-slate-700">
                    <span className="xl:hidden text-[11px] font-bold uppercase text-slate-400">UPS:</span>
                    {upsList.join(', ')}
                  </span>

                  <span className="flex flex-wrap xl:justify-center gap-1.5 text-xs font-semibold text-slate-700">
                    <span className="xl:hidden text-[11px] font-bold uppercase text-slate-400">Spacing:</span>
                    {spacingList.join(', ')}
                  </span>

                  <span className="flex flex-wrap xl:justify-center gap-1.5 text-xs font-semibold text-slate-700">
                    <span className="xl:hidden text-[11px] font-bold uppercase text-slate-400">Across:</span>
                    {acrossList.join(', ')}
                  </span>

                  <ChevronRight size={18} className="hidden xl:block text-slate-300 group-hover:text-slate-700 transition" />
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Add / Edit Product Modal */}
      {formModal}

      {/* Import Products Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200/80 max-w-lg w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl">
                  <UploadCloud size={20} className="stroke-[2.2]" />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                    Import Products from Excel
                  </h2>
                  <p className="text-xs text-slate-500">
                    Upload an .xlsx or .xls file with product details
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => {
                  setShowImportModal(false);
                  setImportFile(null);
                  setImportResult(null);
                }}
                disabled={isImporting}
                className="text-slate-400 hover:text-slate-600"
              >
                <X size={18} />
              </Button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              {/* Info Note on Units and Formatting */}
              <div className="p-3.5 bg-blue-50/70 border border-blue-200/80 rounded-xl space-y-1.5 text-xs text-blue-900">
                <div className="flex items-center gap-1.5 font-bold">
                  <FileSpreadsheet size={15} className="text-blue-600" />
                  <span>Supported Format & Units</span>
                </div>
                <p className="text-[11px] text-blue-800 leading-relaxed">
                  Both <strong>MM</strong> (millimeter) and <strong>MTR</strong> (meter) units are supported. If units or dimensions are specified in the product name or notes (e.g. <em>110 X 300 MTR</em>), they will be automatically parsed. Existing products will be updated without losing historical records.
                </p>
              </div>

              {/* File Dropzone / Selector */}
              {!importResult && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Select Spreadsheet File (.xlsx, .xls)
                  </label>
                  <label className="border-2 border-dashed border-slate-300 hover:border-red-400 rounded-2xl p-6 flex flex-col items-center justify-center gap-2 cursor-pointer bg-slate-50/60 hover:bg-red-50/20 transition group">
                    <FileUp size={32} className="text-slate-400 group-hover:text-red-500 transition" />
                    <div className="text-center">
                      <p className="text-xs font-semibold text-slate-700">
                        {importFile ? importFile.name : 'Click to choose or drop Excel file here'}
                      </p>
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        {importFile ? `${(importFile.size / 1024).toFixed(1)} KB` : 'Excel files up to 15MB'}
                      </p>
                    </div>
                    <input
                      type="file"
                      accept=".xlsx, .xls"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files[0]) {
                          setImportFile(e.target.files[0]);
                          setImportResult(null);
                        }
                      }}
                    />
                  </label>
                </div>
              )}

              {/* Import Result Summary Card */}
              {importResult && (
                <div className="space-y-3">
                  <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
                    <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                      <CheckCircle2 size={18} className="text-emerald-600" />
                      <span>{importResult.message || 'Import Completed!'}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs text-emerald-900 pt-1">
                      <div className="bg-white/80 p-2 rounded-lg border border-emerald-100">
                        <span className="text-[10px] uppercase text-emerald-700 block font-semibold">Total Processed</span>
                        <span className="text-base font-bold">{importResult.totalProcessed || 0}</span>
                      </div>
                      <div className="bg-white/80 p-2 rounded-lg border border-emerald-100">
                        <span className="text-[10px] uppercase text-emerald-700 block font-semibold">New Created</span>
                        <span className="text-base font-bold text-emerald-600">+{importResult.createdCount || 0}</span>
                      </div>
                      <div className="bg-white/80 p-2 rounded-lg border border-emerald-100">
                        <span className="text-[10px] uppercase text-emerald-700 block font-semibold">Updated</span>
                        <span className="text-base font-bold text-blue-600">{importResult.updatedCount || 0}</span>
                      </div>
                      <div className="bg-white/80 p-2 rounded-lg border border-emerald-100">
                        <span className="text-[10px] uppercase text-emerald-700 block font-semibold">Units Split</span>
                        <span className="text-xs font-bold text-slate-800">
                          MM: {importResult.unitBreakdown?.mm || 0} | MTR: {importResult.unitBreakdown?.mtr || 0}
                        </span>
                      </div>
                    </div>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full text-slate-600"
                    onClick={() => {
                      setImportFile(null);
                      setImportResult(null);
                    }}
                  >
                    Upload Another File
                  </Button>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="ghost"
                size="md"
                onClick={() => {
                  setShowImportModal(false);
                  setImportFile(null);
                  setImportResult(null);
                }}
                disabled={isImporting}
              >
                {importResult ? 'Close' : 'Cancel'}
              </Button>
              {!importResult && (
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  icon={UploadCloud}
                  loading={isImporting}
                  disabled={!importFile}
                  onClick={handleImportSubmit}
                >
                  Start Import
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Product Details & Job Time Management Modal */}
      <ProductDetailsModal
        isOpen={showDetailsModal}
        onClose={() => {
          setShowDetailsModal(false);
          setSelectedProductForDetails(null);
        }}
        product={selectedProductForDetails}
        onUpdateProduct={handleProductUpdated}
      />
    </div>
  );
}

