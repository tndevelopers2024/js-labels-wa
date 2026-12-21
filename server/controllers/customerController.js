const mongoose = require('mongoose');
const ExcelJS = require('exceljs');

// UPS / Spacing / Across values for Excel exports (one value per column)
const layoutCells = (p = {}) => [
  `${p.ups > 0 ? p.ups : 1}UPS`,
  p.spacing === 'with' ? 'With Spacing' : 'Without Spacing',
  `${p.across > 0 ? p.across : 1}A`
];
const Customer = require('../models/Customer');
const Order = require('../models/Order');
const Activity = require('../models/Activity');
const Lead = require('../models/Lead');
const {
  parseCustomersFromInvoiceWorkbook,
  generateCustomersExcelWorkbook
} = require('../utils/customerExcelHelper');

// Sync Won Leads into Customer Documents so all won leads appear in Customer Directory
const syncWonLeadsToCustomers = async () => {
  try {
    const wonLeads = await Lead.find({ status: 'won' });
    for (const lead of wonLeads) {
      const existingCust = await Customer.findOne({ $or: [{ leadId: lead._id }, { phone: lead.phone }] });
      if (!existingCust) {
        await Customer.create({
          name: lead.name,
          company: lead.company,
          phone: lead.phone,
          email: lead.email,
          leadId: lead._id,
          salesExecutive: lead.assignedTo,
          customerType: 'Regular',
          paymentTerms: '30 Days'
        });
      }
    }
  } catch (err) {
    console.warn('Error syncing won leads to customers:', err);
  }
};

// GET /api/customers
const getCustomers = async (req, res) => {
  try {
    await syncWonLeadsToCustomers();
    const { search, page = 1, limit = 1000, sort = 'alphabetical' } = req.query;

    let queryFilter = { ...req.scopeFilter };

    if (search && search.trim()) {
      const searchRegex = new RegExp(search.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&'), 'i');
      queryFilter.$or = [
        { name: searchRegex },
        { company: searchRegex },
        { phone: searchRegex },
        { phone2: searchRegex },
        { email: searchRegex },
        { city: searchRegex },
        { state: searchRegex },
        { pincode: searchRegex },
        { address: searchRegex },
        { billingAttention: searchRegex }
      ];
    }

    const isLatest = sort === 'latest' || sort === 'recent';
    const sortOption = isLatest
      ? { updatedAt: -1, createdAt: -1 }
      : { name: 1, company: 1, createdAt: -1 };

    const limitNum = parseInt(limit, 10) || 1000;
    const pageNum = parseInt(page, 10) || 1;
    const skip = (pageNum - 1) * limitNum;

    let customerQuery = Customer.find(queryFilter)
      .populate('salesExecutive', 'name email avatarUrl role');

    if (!isLatest) {
      customerQuery = customerQuery.collation({ locale: 'en', strength: 2 });
    }

    const [customers, total] = await Promise.all([
      customerQuery
        .sort(sortOption)
        .skip(skip)
        .limit(limitNum),
      Customer.countDocuments(queryFilter)
    ]);

    return res.json({
      customers,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum) || 1
    });
  } catch (error) {
    console.error('Error fetching customers:', error);
    return res.status(500).json({ message: 'Server error fetching customers' });
  }
};

// GET /api/customers/export-all
const exportAllCustomersExcel = async (req, res) => {
  try {
    const { search } = req.query;
    let queryFilter = { ...req.scopeFilter };

    if (search && search.trim()) {
      const searchRegex = new RegExp(search.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&'), 'i');
      queryFilter.$or = [
        { name: searchRegex },
        { company: searchRegex },
        { phone: searchRegex },
        { phone2: searchRegex },
        { email: searchRegex },
        { city: searchRegex },
        { state: searchRegex },
        { pincode: searchRegex },
        { address: searchRegex },
        { billingAttention: searchRegex }
      ];
    }

    const customers = await Customer.find(queryFilter)
      .populate('salesExecutive', 'name email avatarUrl role')
      .sort({ name: 1, updatedAt: -1 });

    const workbook = generateCustomersExcelWorkbook(customers, {
      title: 'JS LABELS — CUSTOMER DIRECTORY & BILLING DETAILS'
    });

    const nowStr = new Date().toISOString().split('T')[0];
    const filename = `JS_Labels_Customers_${nowStr}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error('Error exporting all customers to Excel:', error);
    if (!res.headersSent) {
      return res.status(500).json({ message: 'Server error generating customers Excel export' });
    }
  }
};

// POST /api/customers/import-excel
const importCustomersExcel = async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ message: 'Please upload a valid .xlsx or .xls file' });
    }

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(req.file.buffer);

    const { parsedCustomers, errors } = parseCustomersFromInvoiceWorkbook(workbook);
    if (!parsedCustomers || parsedCustomers.length === 0) {
      return res.status(400).json({
        message: 'No valid customer records found in the uploaded spreadsheet',
        errors
      });
    }

    let createdCount = 0;
    let updatedCount = 0;

    for (const c of parsedCustomers) {
      const orConditions = [{ name: new RegExp(`^${c.name.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i') }];
      if (c.phone) {
        orConditions.push({ phone: c.phone });
      }
      if (c.gstNo) {
        orConditions.push({ gstNo: c.gstNo });
      }

      const existing = await Customer.findOne({
        $or: orConditions,
        isDeleted: { $ne: true }
      });

      if (existing) {
        if (!existing.phone && c.phone) existing.phone = c.phone;
        if (c.phone2) {
          if (!existing.phone2) {
            existing.phone2 = c.phone2;
          } else {
            const existingPhones = existing.phone2.split(',').map(s => s.trim());
            const newPhones = c.phone2.split(',').map(s => s.trim());
            newPhones.forEach(np => {
              if (np && !existingPhones.includes(np)) existingPhones.push(np);
            });
            existing.phone2 = existingPhones.join(', ');
          }
        }
        if (!existing.email && c.email) existing.email = c.email;
        if (!existing.gstNo && c.gstNo) existing.gstNo = c.gstNo;
        if (c.company && (!existing.company || existing.company === existing.name)) existing.company = c.company;
        if (c.address) existing.address = c.address;
        if (c.city) existing.city = c.city;
        if (c.state) existing.state = c.state;
        if (c.pincode) existing.pincode = c.pincode;
        if (c.country) existing.country = c.country;
        if (c.billingAttention) existing.billingAttention = c.billingAttention;
        if (c.billingPhone) existing.billingPhone = c.billingPhone;
        if (c.creditLimit && (!existing.creditLimit || existing.creditLimit === 100000)) existing.creditLimit = c.creditLimit;
        if (c.paymentTerms && (!existing.paymentTerms || existing.paymentTerms === '30 Days')) existing.paymentTerms = c.paymentTerms;

        await existing.save();
        updatedCount++;
      } else {
        await Customer.create({
          name: c.name,
          company: c.company || c.name,
          phone: c.phone,
          phone2: c.phone2,
          email: c.email,
          gstNo: c.gstNo,
          address: c.address,
          city: c.city,
          state: c.state,
          pincode: c.pincode,
          country: c.country || 'India',
          billingAttention: c.billingAttention,
          billingPhone: c.billingPhone,
          creditLimit: c.creditLimit || 100000,
          customerType: 'Regular',
          paymentTerms: c.paymentTerms || '30 Days'
        });
        createdCount++;
      }
    }

    return res.json({
      message: `Import complete: ${createdCount} customers created, ${updatedCount} customers updated.`,
      summary: {
        totalParsed: parsedCustomers.length,
        createdCount,
        updatedCount,
        errorsCount: errors.length
      },
      errors
    });
  } catch (error) {
    console.error('Error importing customers from Excel:', error);
    return res.status(500).json({ message: 'Server error processing customer Excel import: ' + error.message });
  }
};

// POST /api/customers
const createCustomer = async (req, res) => {
  try {
    const {
      name,
      company,
      phone,
      phone2,
      email,
      gstNo,
      address,
      city,
      state,
      pincode,
      country,
      billingAttention,
      billingPhone,
      customerType,
      paymentTerms,
      creditLimit,
      tags
    } = req.body;

    if (!name) {
      return res.status(400).json({ message: 'Customer name is required' });
    }

    let cleanPhone = undefined;
    if (phone) {
      const digitsOnly = phone.toString().replace(/\D/g, '');
      if (digitsOnly.length < 7 || digitsOnly.length > 15) {
        return res.status(400).json({ message: 'Please enter a valid phone number (7 to 15 digits)' });
      }
      cleanPhone = phone.toString().trim();
    }

    if (email && email.trim()) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email.trim())) {
        return res.status(400).json({ message: 'Please enter a valid email address' });
      }
    }

    const customer = await Customer.create({
      name: name.trim(),
      company: company ? company.trim() : undefined,
      phone: cleanPhone || phone,
      phone2: phone2 ? phone2.toString().trim() : '',
      email: email ? email.trim().toLowerCase() : undefined,
      gstNo,
      address,
      city,
      state: state || '',
      pincode: pincode || '',
      country: country || 'India',
      billingAttention: billingAttention || '',
      billingPhone: billingPhone || '',
      customerType: customerType || 'Regular',
      paymentTerms: paymentTerms || '30 Days',
      creditLimit: creditLimit || 100000,
      currentBalance: 0,
      tags: tags || ['Customer'],
      salesExecutive: req.user.role === 'caller' ? req.user.id : (req.body.salesExecutive || null)
    });

    await Activity.create({
      relatedType: 'customer',
      relatedId: customer._id,
      type: 'status_change',
      description: `New customer account created for ${customer.name}`,
      createdBy: req.user.id
    });

    return res.status(201).json(customer);
  } catch (error) {
    console.error('Error creating customer:', error);
    return res.status(500).json({ message: 'Server error creating customer' });
  }
};

// GET /api/customers/:id
const getCustomerById = async (req, res) => {
  try {
    const { id } = req.params;

    const customer = await Customer.findById(id).setOptions({ includeDeleted: true })
      .populate('salesExecutive', 'name email phone avatarUrl role');

    if (!customer) {
      return res.status(404).json({ message: 'Customer not found' });
    }

    // Ownership check for caller
    if (req.user.role === 'caller' && customer.salesExecutive?._id?.toString() !== req.user.id) {
      return res.status(403).json({ message: 'Forbidden: You can only view customers assigned to you' });
    }

    return res.json(customer);
  } catch (error) {
    console.error('Error fetching customer detail:', error);
    return res.status(500).json({ message: 'Server error fetching customer detail' });
  }
};

// GET /api/customers/:id/summary
const getCustomerSummary = async (req, res) => {
  try {
    const { id } = req.params;

    const customerObjId = new mongoose.Types.ObjectId(id);

    // Fetch basic order metrics
    const orders = await Order.find({ customerId: customerObjId, isDeleted: { $ne: true } }).sort({ orderDate: -1 });

    const totalOrders = orders.length;
    const pricedOrders = orders.filter(o => o.amount != null && !isNaN(o.amount) && o.amount > 0);
    const pricedCount = pricedOrders.length;
    const hasPricing = pricedCount > 0;
    const totalSpent = hasPricing ? pricedOrders.reduce((sum, o) => sum + o.amount, 0) : null;
    const avgOrderValue = hasPricing ? Math.round(totalSpent / pricedCount) : null;
    const lastOrder = orders.length > 0 ? { orderDate: orders[0].orderDate || orders[0].createdAt, amount: orders[0].amount } : null;
    const repeatOrders = totalOrders > 1 ? totalOrders - 1 : 0;
    const repeatOrderRate = totalOrders > 0 ? Math.round((repeatOrders / totalOrders) * 100) : 0;

    // Aggregate Top Products across customer's orders
    const topProducts = await Order.aggregate([
      { $match: { customerId: customerObjId, isDeleted: { $ne: true }, status: { $ne: 'cancelled' } } },
      { $unwind: "$lineItems" },
      {
        $group: {
          _id: { $ifNull: ["$lineItems.productId", "$lineItems.name"] },
          name: { $first: "$lineItems.name" },
          dimensionKey: { $first: "$lineItems.dimensionKey" },
          totalQty: { $sum: "$lineItems.qty" },
          totalAmount: {
            $sum: {
              $cond: [
                { $gt: ["$lineItems.lineTotal", 0] },
                "$lineItems.lineTotal",
                { $multiply: ["$lineItems.qty", { $ifNull: ["$lineItems.price", 0] }] }
              ]
            }
          }
        }
      },
      { $sort: { totalQty: -1 } },
      { $limit: 5 }
    ]);

    return res.json({
      totalOrders,
      totalSpent,
      hasPricing,
      pricingCoverage: {
        pricedCount,
        totalCount: totalOrders
      },
      lastOrder,
      avgOrderValue,
      repeatOrders,
      repeatOrderRate,
      topProducts: topProducts || []
    });
  } catch (error) {
    console.error('Error computing customer summary:', error);
    return res.status(500).json({ message: 'Server error computing customer summary' });
  }
};

// GET /api/customers/:id/orders
const getCustomerOrders = async (req, res) => {
  try {
    const { id } = req.params;

    const orders = await Order.find({ customerId: id })
      .populate('salesExecutive', 'name email avatarUrl')
      .sort({ orderDate: -1 });

    return res.json(orders);
  } catch (error) {
    console.error('Error fetching customer orders:', error);
    return res.status(500).json({ message: 'Server error fetching customer orders' });
  }
};

// GET /api/customers/:id/timeline
const getCustomerTimeline = async (req, res) => {
  try {
    const { id } = req.params;

    const customer = await Customer.findById(id);
    if (!customer) {
      return res.status(404).json({ message: 'Customer not found' });
    }

    const customerOrders = await Order.find({ customerId: id }).select('_id');
    const orderIds = customerOrders.map(o => o._id);

    const queryFilter = {
      $or: [
        { relatedType: 'customer', relatedId: id },
        { relatedType: 'order', relatedId: { $in: orderIds } }
      ]
    };

    if (customer.leadId) {
      queryFilter.$or.push({ relatedType: 'lead', relatedId: customer.leadId });
    }

    const activities = await Activity.find(queryFilter)
      .populate('createdBy', 'name email avatarUrl role')
      .sort({ createdAt: -1 });

    return res.json(activities);
  } catch (error) {
    console.error('Error fetching customer timeline:', error);
    return res.status(500).json({ message: 'Server error fetching customer timeline' });
  }
};

// PUT or PATCH /api/customers/:id
const updateCustomer = async (req, res) => {
  try {
    const { id } = req.params;
    const customer = await Customer.findById(id);
    if (!customer) {
      return res.status(404).json({ message: 'Customer account not found' });
    }

    const {
      name,
      company,
      phone,
      phone2,
      email,
      gstNo,
      address,
      city,
      state,
      pincode,
      country,
      billingAttention,
      billingPhone,
      customerType,
      source,
      priority,
      expectedReorderDate
    } = req.body;

    let cleanPhone = undefined;
    if (phone !== undefined) {
      if (phone) {
        const digitsOnly = phone.toString().replace(/\D/g, '');
        if (digitsOnly.length < 7 || digitsOnly.length > 15) {
          return res.status(400).json({ message: 'Please enter a valid phone number (7 to 15 digits)' });
        }
        cleanPhone = phone.toString().trim();
      } else {
        cleanPhone = '';
      }
    }

    if (name) customer.name = name.trim();
    if (company !== undefined) customer.company = company ? company.trim() : '';
    if (cleanPhone !== undefined) customer.phone = cleanPhone;
    if (phone2 !== undefined) customer.phone2 = phone2 ? phone2.toString().trim() : '';
    if (email !== undefined) customer.email = email ? email.trim().toLowerCase() : '';
    if (gstNo !== undefined) customer.gstNo = gstNo;
    if (address !== undefined) customer.address = address;
    if (city !== undefined) customer.city = city;
    if (state !== undefined) customer.state = state;
    if (pincode !== undefined) customer.pincode = pincode;
    if (country !== undefined) customer.country = country;
    if (billingAttention !== undefined) customer.billingAttention = billingAttention;
    if (billingPhone !== undefined) customer.billingPhone = billingPhone;
    if (customerType !== undefined) customer.customerType = customerType;
    if (source !== undefined) customer.source = source;
    if (priority !== undefined) customer.priority = priority;

    let parsedExpectedDate = undefined;
    if (expectedReorderDate) {
      const d = new Date(expectedReorderDate);
      if (!isNaN(d.getTime())) {
        parsedExpectedDate = d;
        customer.expectedReorderDate = parsedExpectedDate;
      }
    }

    await customer.save();

    // 1. Sync linked Lead if exists
    const Lead = require('../models/Lead');
    let linkedLead = null;
    if (customer.leadId) {
      linkedLead = await Lead.findById(customer.leadId);
    } else {
      linkedLead = await Lead.findOne({ phone: customer.phone });
    }

    if (linkedLead) {
      if (name) linkedLead.name = customer.name;
      if (company !== undefined) linkedLead.company = customer.company;
      if (cleanPhone !== undefined && cleanPhone) linkedLead.phone = customer.phone;
      if (email !== undefined) linkedLead.email = customer.email;
      if (gstNo !== undefined) linkedLead.gstNo = customer.gstNo;
      if (address !== undefined) linkedLead.address = customer.address;
      if (city !== undefined) linkedLead.city = customer.city;
      if (source) {
        const srcStr = source.toString().trim();
        const mapped = srcStr.toLowerCase().replace(/[\s-]+/g, '_');
        const validEnums = ['website', 'referral', 'walk_in', 'google_ads', 'tele_caller', 'other'];
        linkedLead.source = validEnums.includes(mapped) ? mapped : srcStr;
      }
      if (priority) linkedLead.priority = priority;
      if (parsedExpectedDate) linkedLead.nextFollowUpDate = parsedExpectedDate;
      await linkedLead.save();
    }

    // 2. Sync open FollowUp documents for customer and linked lead
    const FollowUp = require('../models/FollowUp');
    if (parsedExpectedDate) {
      await FollowUp.updateMany(
        { relatedType: 'customer', relatedId: customer._id, status: 'open' },
        { $set: { dueDate: parsedExpectedDate } }
      );
      if (linkedLead) {
        await FollowUp.updateMany(
          { relatedType: 'lead', relatedId: linkedLead._id, status: 'open' },
          { $set: { dueDate: parsedExpectedDate } }
        );
      }
    }

    // Create activity audit entry
    if (parsedExpectedDate) {
      const formattedDateStr = parsedExpectedDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
      await Activity.create({
        relatedType: 'customer',
        relatedId: customer._id,
        type: 'reorder_date',
        description: `Updated Next Pre-order / Reorder date to ${formattedDateStr} (${customer.name})`,
        createdBy: req.user.id
      });
      if (linkedLead) {
        await Activity.create({
          relatedType: 'lead',
          relatedId: linkedLead._id,
          type: 'reorder_date',
          description: `Updated Next Pre-order / Reorder date to ${formattedDateStr} (${customer.name})`,
          createdBy: req.user.id
        });
      }
    } else {
      await Activity.create({
        relatedType: 'customer',
        relatedId: customer._id,
        type: 'status_change',
        description: `Updated customer details (${customer.name})`,
        createdBy: req.user.id
      });
    }

    const updatedCustomer = await Customer.findById(customer._id)
      .populate('salesExecutive', 'name email phone avatarUrl role');

    return res.json(updatedCustomer);
  } catch (error) {
    console.error('Error updating customer:', error);
    return res.status(500).json({ message: 'Server error updating customer' });
  }
};

// GET /api/customers/:id/export-excel
const exportCustomerExcel = async (req, res) => {
  try {
    const { id } = req.params;

    const customer = await Customer.findById(id).setOptions({ includeDeleted: true })
      .populate('salesExecutive', 'name email phone avatarUrl role');

    if (!customer) {
      return res.status(404).json({ message: 'Customer not found' });
    }

    // Ownership check for caller
    if (req.user.role === 'caller' && customer.salesExecutive?._id?.toString() !== req.user.id) {
      return res.status(403).json({ message: 'Forbidden: You can only export customers assigned to you' });
    }

    // Fetch customer's orders and populated line items
    const orders = await Order.find({ customerId: id, isDeleted: { $ne: true } })
      .populate('lineItems.productId')
      .populate('salesExecutive', 'name email')
      .sort({ orderDate: -1 });

    // Fetch customer activities / timeline
    const orderIds = orders.map(o => o._id);
    const activities = await Activity.find({
      $or: [
        { relatedType: 'customer', relatedId: id },
        { relatedType: 'order', relatedId: { $in: orderIds } }
      ]
    }).populate('createdBy', 'name email role').sort({ createdAt: -1 });

    // Metrics
    const totalOrdersCount = orders.length;
    const reorderProbability = customer.reorderProbability || 0;
    const expectedDateStr = customer.expectedReorderDate
      ? new Date(customer.expectedReorderDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
      : 'Not Scheduled';
    const lastOrderDateStr = orders.length > 0
      ? new Date(orders[0].orderDate || orders[0].createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
      : 'No orders placed';
    const repeatOrdersCount = totalOrdersCount > 1 ? totalOrdersCount - 1 : 0;
    const repeatOrderRate = totalOrdersCount > 0 ? `${Math.round((repeatOrdersCount / totalOrdersCount) * 100)}%` : '0%';

    // Initialize Excel Workbook
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'JS Labels CRM';
    workbook.lastModifiedBy = req.user.name || 'System User';
    workbook.created = new Date();
    workbook.modified = new Date();

    const headerFill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0F172A' } // Dark Slate Navy #0F172A
    };
    const headerFont = {
      name: 'Calibri',
      size: 11,
      bold: true,
      color: { argb: 'FFFFFFFF' }
    };
    const sectionFill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E293B' } // Slate 800
    };
    const sectionFont = {
      name: 'Calibri',
      size: 11,
      bold: true,
      color: { argb: 'FFFFFFFF' }
    };
    const labelFill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFF1F5F9' } // Slate 100
    };
    const labelFont = {
      name: 'Calibri',
      size: 10,
      bold: true,
      color: { argb: 'FF334155' } // Slate 700
    };
    const dataFont = {
      name: 'Calibri',
      size: 10,
      color: { argb: 'FF0F172A' }
    };
    const thinBorder = {
      top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
    };

    // ================= SHEET 1: Purchase Summary & Profile =================
    const summarySheet = workbook.addWorksheet('Purchase Summary', {
      views: [{ showGridLines: true }]
    });

    // Main Title Banner
    summarySheet.mergeCells('A1:G1');
    const titleCell = summarySheet.getCell('A1');
    titleCell.value = 'JS LABELS — CUSTOMER PROFILE & PURCHASE REPORT';
    titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = headerFill;
    titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
    summarySheet.getRow(1).height = 32;

    summarySheet.mergeCells('A2:G2');
    const subTitleCell = summarySheet.getCell('A2');
    subTitleCell.value = `Generated on: ${new Date().toLocaleString('en-IN')} | Exported By: ${req.user.name || 'Admin'} (${req.user.role || 'Staff'})`;
    subTitleCell.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF64748B' } };
    subTitleCell.alignment = { vertical: 'middle', horizontal: 'center' };
    summarySheet.getRow(2).height = 18;

    // Section 1: Customer Profile Details
    summarySheet.mergeCells('A4:G4');
    const sec1 = summarySheet.getCell('A4');
    sec1.value = '1. CUSTOMER PROFILE INFORMATION';
    sec1.font = sectionFont;
    sec1.fill = sectionFill;
    sec1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    summarySheet.getRow(4).height = 24;

    const profileRows = [
      ['Customer Name', customer.name || 'N/A', '', 'Company Name', customer.company || 'Individual Prospect', ''],
      ['Phone Number', customer.phone || 'N/A', '', 'Email Address', customer.email || 'N/A', ''],
      ['GST Number', customer.gstNo || 'N/A', '', 'Customer Type', customer.customerType || 'Regular', ''],
      ['Location / Address', customer.address || customer.city || 'N/A', '', 'Lead / Acq Source', customer.source || 'Website', ''],
      ['Sales Executive', customer.salesExecutive?.name || 'Unassigned', '', 'Customer Since', customer.createdAt ? new Date(customer.createdAt).toLocaleDateString('en-IN') : 'N/A', '']
    ];

    profileRows.forEach((rowVals, idx) => {
      const rNum = 5 + idx;
      const row = summarySheet.getRow(rNum);
      row.values = [rowVals[0], rowVals[1], '', rowVals[3], rowVals[4], ''];
      summarySheet.mergeCells(`B${rNum}:C${rNum}`);
      summarySheet.mergeCells(`E${rNum}:G${rNum}`);

      ['A', 'D'].forEach(col => {
        const c = summarySheet.getCell(`${col}${rNum}`);
        c.fill = labelFill;
        c.font = labelFont;
        c.border = thinBorder;
        c.alignment = { vertical: 'middle', horizontal: 'left' };
      });
      ['B', 'E'].forEach(col => {
        const c = summarySheet.getCell(`${col}${rNum}`);
        c.font = dataFont;
        c.border = thinBorder;
        c.alignment = { vertical: 'middle', horizontal: 'left' };
      });
      row.height = 20;
    });

    // Section 2: Purchase & Reorder Analytics
    const rSec2 = 11;
    summarySheet.mergeCells(`A${rSec2}:G${rSec2}`);
    const sec2 = summarySheet.getCell(`A${rSec2}`);
    sec2.value = '2. PURCHASE & REORDER METRICS';
    sec2.font = sectionFont;
    sec2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } }; // Teal/Emerald
    sec2.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    summarySheet.getRow(rSec2).height = 24;

    const metricRows = [
      ['Total Orders Placed', totalOrdersCount, '', 'Reorder Probability', `${reorderProbability}%`, ''],
      ['Next Reorder Date', expectedDateStr, '', 'Last Order Date', lastOrderDateStr, ''],
      ['Repeat Orders Count', repeatOrdersCount, '', 'Repeat Order Rate', repeatOrderRate, '']
    ];

    metricRows.forEach((rowVals, idx) => {
      const rNum = rSec2 + 1 + idx;
      summarySheet.getRow(rNum).values = [rowVals[0], rowVals[1], '', rowVals[3], rowVals[4], ''];
      summarySheet.mergeCells(`B${rNum}:C${rNum}`);
      summarySheet.mergeCells(`E${rNum}:G${rNum}`);

      ['A', 'D'].forEach(col => {
        const c = summarySheet.getCell(`${col}${rNum}`);
        c.fill = labelFill;
        c.font = labelFont;
        c.border = thinBorder;
        c.alignment = { vertical: 'middle', horizontal: 'left' };
      });
      ['B', 'E'].forEach(col => {
        const c = summarySheet.getCell(`${col}${rNum}`);
        c.font = { ...dataFont, bold: true };
        c.border = thinBorder;
        c.alignment = { vertical: 'middle', horizontal: 'left' };
      });
      summarySheet.getRow(rNum).height = 20;
    });

    // Section 3: Order History Overview
    const rSec3 = 16;
    summarySheet.mergeCells(`A${rSec3}:G${rSec3}`);
    const sec3 = summarySheet.getCell(`A${rSec3}`);
    sec3.value = '3. ORDER HISTORY OVERVIEW';
    sec3.font = sectionFont;
    sec3.fill = sectionFill;
    sec3.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    summarySheet.getRow(rSec3).height = 24;

    const orderHeaders = ['Order No', 'Order Date', 'Status', 'Delivery Date', 'Delivery Address', 'Line Items', 'Total Quantity'];
    const headerRow = summarySheet.getRow(rSec3 + 1);
    headerRow.values = orderHeaders;
    headerRow.height = 24;
    headerRow.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.border = thinBorder;
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
    });

    if (orders.length === 0) {
      const emptyRow = summarySheet.getRow(rSec3 + 2);
      summarySheet.mergeCells(`A${rSec3 + 2}:G${rSec3 + 2}`);
      const emptyCell = summarySheet.getCell(`A${rSec3 + 2}`);
      emptyCell.value = 'No orders recorded for this customer account.';
      emptyCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF94A3B8' } };
      emptyCell.alignment = { vertical: 'middle', horizontal: 'center' };
      emptyRow.height = 22;
    } else {
      orders.forEach((ord, oIdx) => {
        const rNum = rSec3 + 2 + oIdx;
        const oRow = summarySheet.getRow(rNum);

        const orderDateStr = ord.orderDate ? new Date(ord.orderDate).toLocaleDateString('en-IN') : 'N/A';
        const deliveryDateStr = ord.deliveryDate ? new Date(ord.deliveryDate).toLocaleDateString('en-IN') : 'Pending';
        const lineCount = (ord.lineItems || []).length;
        const totalQty = (ord.lineItems || []).reduce((sum, li) => sum + (Number(li.qty) || 0), 0);

        oRow.values = [
          ord.orderNo || `ORD-${ord._id.toString().slice(-6).toUpperCase()}`,
          orderDateStr,
          (ord.status || 'confirmed').toUpperCase(),
          deliveryDateStr,
          ord.deliveryAddress || customer.address || 'Standard Delivery Address',
          lineCount,
          totalQty
        ];

        const isZebra = oIdx % 2 === 1;
        oRow.eachCell((cell) => {
          cell.font = dataFont;
          cell.border = thinBorder;
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
          if (isZebra) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
          }
        });
        oRow.height = 20;
      });
    }

    // Set auto column widths for Sheet 1
    summarySheet.columns = [
      { key: 'A', width: 22 },
      { key: 'B', width: 24 },
      { key: 'C', width: 16 },
      { key: 'D', width: 20 },
      { key: 'E', width: 30 },
      { key: 'F', width: 14 },
      { key: 'G', width: 16 }
    ];

    // ================= SHEET 2: Purchased Products Summary =================
    // One row per distinct product the customer has bought, every detail in its own column.
    const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN') : '—');
    const resolveDims = (p, li) => {
      let w = Number(p.widthMm) || 0;
      let h = Number(p.heightMm) || 0;
      const key = li.dimensionKey || p.dimensionKey || '';
      if (!(w > 0 || h > 0)) {
        const m = String(key).match(/^(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)/i);
        if (m) { w = parseFloat(m[1]); h = parseFloat(m[2]); }
      }
      return { w: w > 0 ? w : '—', h: h > 0 ? h : '—', key: key || 'N/A' };
    };
    const latestJobTime = (p) => {
      const jt = (p.jobTimes || []).slice().sort((a, b) => new Date(b.date) - new Date(a.date))[0];
      return jt ? `${jt.timeSpent} (${jt.date})` : '—';
    };

    const productAgg = new Map();
    orders.forEach((ord) => {
      (ord.lineItems || []).forEach((li) => {
        const p = li.productId || {};
        const id = String(p._id || li.name || 'custom');
        const qty = Number(li.qty) || 0;
        const price = li.price != null && !isNaN(li.price) ? Number(li.price) : (p.unitPrice != null ? Number(p.unitPrice) : 0);
        const total = li.lineTotal != null && !isNaN(li.lineTotal) ? Number(li.lineTotal) : qty * price;
        const when = ord.orderDate || ord.createdAt;
        let agg = productAgg.get(id);
        if (!agg) {
          agg = { p, li, orders: new Set(), qty: 0, value: 0, first: when, last: when };
          productAgg.set(id, agg);
        }
        agg.orders.add(String(ord._id));
        agg.qty += qty;
        agg.value += total;
        if (when && (!agg.first || new Date(when) < new Date(agg.first))) agg.first = when;
        if (when && (!agg.last || new Date(when) > new Date(agg.last))) agg.last = when;
      });
    });

    const prodSheet = workbook.addWorksheet('Purchased Products', {
      views: [{ state: 'frozen', ySplit: 1, showGridLines: true }]
    });
    const prodCols = [
      { h: '#', w: 6, a: 'center' },
      { h: 'Product Name', w: 32, a: 'left' },
      { h: 'Label Name', w: 20, a: 'left' },
      { h: 'Plate Name', w: 20, a: 'left' },
      { h: 'Industry', w: 16, a: 'left' },
      { h: 'Material', w: 24, a: 'left' },
      { h: 'Colour', w: 14, a: 'left' },
      { h: 'Dimension Key', w: 16, a: 'center' },
      { h: 'Width', w: 10, a: 'center' },
      { h: 'Height', w: 10, a: 'center' },
      { h: 'Unit', w: 8, a: 'center' },
      { h: 'UPS', w: 9, a: 'center' },
      { h: 'Spacing', w: 17, a: 'center' },
      { h: 'Across', w: 9, a: 'center' },
      { h: 'Usage Cycle (Days)', w: 12, a: 'center' },
      { h: 'Latest Job Time', w: 22, a: 'left' },
      { h: 'Orders', w: 9, a: 'center' },
      { h: 'Total Quantity', w: 14, a: 'right' },
      { h: 'Total Value (₹)', w: 16, a: 'right' },
      { h: 'First Ordered', w: 14, a: 'center' },
      { h: 'Last Ordered', w: 14, a: 'center' }
    ];
    const prodHeaderRow = prodSheet.getRow(1);
    prodHeaderRow.values = prodCols.map((c) => c.h);
    prodHeaderRow.height = 28;
    prodHeaderRow.eachCell((cell, i) => {
      cell.fill = headerFill;
      cell.font = headerFont;
      cell.border = thinBorder;
      cell.alignment = { vertical: 'middle', horizontal: prodCols[i - 1].a, wrapText: true };
    });

    const zebra = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    let prodRow = 2;
    let sumQty = 0;
    let sumValue = 0;
    Array.from(productAgg.values()).forEach((agg, idx) => {
      const { p, li } = agg;
      const d = resolveDims(p, li);
      const [ups, spacing, across] = layoutCells(p);
      sumQty += agg.qty;
      sumValue += agg.value;
      const row = prodSheet.getRow(prodRow);
      row.values = [
        idx + 1,
        p.name || li.name || 'Custom Product',
        p.jobName || '—',
        p.plateName || '—',
        p.category || 'General',
        p.material || '—',
        p.colour || '—',
        d.key,
        d.w,
        d.h,
        (p.unit || 'MM').toUpperCase(),
        ups,
        spacing,
        across,
        p.defaultUsageCycleDays || '—',
        latestJobTime(p),
        agg.orders.size,
        agg.qty,
        agg.value,
        fmtDate(agg.first),
        fmtDate(agg.last)
      ];
      row.height = 20;
      row.eachCell((cell, i) => {
        cell.font = dataFont;
        cell.border = thinBorder;
        cell.alignment = { vertical: 'middle', horizontal: prodCols[i - 1].a };
        if (idx % 2 === 1) cell.fill = zebra;
        if (i === 18) cell.numFmt = '#,##0';
        if (i === 19) cell.numFmt = '₹#,##0.00';
      });
      prodRow++;
    });

    if (prodRow === 2) {
      prodSheet.mergeCells(`A2:${String.fromCharCode(64 + prodCols.length)}2`);
      const emptyCell = prodSheet.getCell('A2');
      emptyCell.value = 'No purchased products recorded for this customer.';
      emptyCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF94A3B8' } };
      emptyCell.alignment = { vertical: 'middle', horizontal: 'center' };
      prodSheet.getRow(2).height = 22;
    } else {
      const totRow = prodSheet.getRow(prodRow);
      totRow.values = ['TOTAL', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', sumQty, sumValue, '', ''];
      prodSheet.mergeCells(`A${prodRow}:Q${prodRow}`);
      totRow.height = 24;
      totRow.eachCell((cell, i) => {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        cell.fill = labelFill;
        cell.border = thinBorder;
        cell.alignment = { vertical: 'middle', horizontal: i === 1 ? 'right' : 'right' };
        if (i === 18) cell.numFmt = '#,##0';
        if (i === 19) cell.numFmt = '₹#,##0.00';
      });
      prodSheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: prodCols.length } };
    }
    prodCols.forEach((c, i) => { prodSheet.getColumn(i + 1).width = c.w; });

    // ================= SHEET 3: Ordered Items & Specifications =================
    // One row per order line item, every detail in its own column.
    const itemsSheet = workbook.addWorksheet('Ordered Items & Specs', {
      views: [{ state: 'frozen', ySplit: 1, showGridLines: true }]
    });
    const itemCols = [
      { h: 'Order No', w: 16, a: 'left' },
      { h: 'Order Date', w: 13, a: 'center' },
      { h: 'Order Status', w: 14, a: 'center' },
      { h: 'Item #', w: 8, a: 'center' },
      { h: 'Product Name', w: 32, a: 'left' },
      { h: 'Label Name', w: 20, a: 'left' },
      { h: 'Plate Name', w: 20, a: 'left' },
      { h: 'Industry', w: 16, a: 'left' },
      { h: 'Material', w: 24, a: 'left' },
      { h: 'Colour', w: 14, a: 'left' },
      { h: 'Dimension Key', w: 16, a: 'center' },
      { h: 'Width', w: 10, a: 'center' },
      { h: 'Height', w: 10, a: 'center' },
      { h: 'Unit', w: 8, a: 'center' },
      { h: 'UPS', w: 9, a: 'center' },
      { h: 'Spacing', w: 17, a: 'center' },
      { h: 'Across', w: 9, a: 'center' },
      { h: 'Usage Cycle (Days)', w: 12, a: 'center' },
      { h: 'Latest Job Time', w: 22, a: 'left' },
      { h: 'Quantity', w: 12, a: 'right' },
      { h: 'Unit Price (₹)', w: 14, a: 'right' },
      { h: 'Line Total (₹)', w: 16, a: 'right' },
      { h: 'Expected Delivery', w: 16, a: 'center' },
      { h: 'Item Description', w: 30, a: 'left' }
    ];
    const itemHeaderRow = itemsSheet.getRow(1);
    itemHeaderRow.values = itemCols.map((c) => c.h);
    itemHeaderRow.height = 28;
    itemHeaderRow.eachCell((cell, i) => {
      cell.fill = headerFill;
      cell.font = headerFont;
      cell.border = thinBorder;
      cell.alignment = { vertical: 'middle', horizontal: itemCols[i - 1].a, wrapText: true };
    });

    let itemRowCounter = 2;
    orders.forEach((ord) => {
      const orderNo = ord.orderNo || `ORD-${ord._id.toString().slice(-6).toUpperCase()}`;
      (ord.lineItems || []).forEach((li, liIdx) => {
        const p = li.productId || {};
        const d = resolveDims(p, li);
        const [ups, spacing, across] = layoutCells(p);
        const qty = Number(li.qty) || 0;
        const price = li.price != null && !isNaN(li.price) ? Number(li.price) : (p.unitPrice != null ? Number(p.unitPrice) : 0);
        const total = li.lineTotal != null && !isNaN(li.lineTotal) ? Number(li.lineTotal) : qty * price;

        const row = itemsSheet.getRow(itemRowCounter);
        row.values = [
          orderNo,
          fmtDate(ord.orderDate || ord.createdAt),
          (ord.status || 'confirmed').toUpperCase(),
          liIdx + 1,
          p.name || li.name || 'Custom Product',
          p.jobName || '—',
          p.plateName || '—',
          p.category || 'General',
          p.material || '—',
          p.colour || '—',
          d.key,
          d.w,
          d.h,
          (p.unit || 'MM').toUpperCase(),
          ups,
          spacing,
          across,
          p.defaultUsageCycleDays || '—',
          latestJobTime(p),
          qty,
          price,
          total,
          ord.deliveryDate ? fmtDate(ord.deliveryDate) : 'Pending',
          li.description || '—'
        ];
        row.height = 20;
        row.eachCell((cell, i) => {
          cell.font = dataFont;
          cell.border = thinBorder;
          cell.alignment = { vertical: 'middle', horizontal: itemCols[i - 1].a };
          if (itemRowCounter % 2 === 1) cell.fill = zebra;
          if (i === 20) cell.numFmt = '#,##0';
          if (i === 21 || i === 22) cell.numFmt = '₹#,##0.00';
        });
        itemRowCounter++;
      });
    });

    if (itemRowCounter === 2) {
      itemsSheet.mergeCells(`A2:${String.fromCharCode(64 + itemCols.length)}2`);
      const emptyCell = itemsSheet.getCell('A2');
      emptyCell.value = 'No individual order items recorded for this customer.';
      emptyCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF94A3B8' } };
      emptyCell.alignment = { vertical: 'middle', horizontal: 'center' };
      itemsSheet.getRow(2).height = 22;
    } else {
      itemsSheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: itemCols.length } };
    }
    itemCols.forEach((c, i) => { itemsSheet.getColumn(i + 1).width = c.w; });

    // ================= SHEET 4: Activity & Follow-up Timeline =================
    if (activities.length > 0) {
      const activitySheet = workbook.addWorksheet('Activity & Notes Log', {
        views: [{ showGridLines: true }]
      });

      const actHeaders = ['Date & Time', 'Activity Type', 'Description / Interaction Details', 'Logged By'];
      const actHeaderRow = activitySheet.getRow(1);
      actHeaderRow.values = actHeaders;
      actHeaderRow.height = 26;
      actHeaderRow.eachCell((cell) => {
        cell.fill = headerFill;
        cell.font = headerFont;
        cell.border = thinBorder;
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      });

      activities.forEach((act, actIdx) => {
        const rNum = 2 + actIdx;
        const row = activitySheet.getRow(rNum);
        const dtStr = act.createdAt ? new Date(act.createdAt).toLocaleString('en-IN') : 'N/A';

        row.values = [
          dtStr,
          (act.type || 'activity').toUpperCase(),
          act.description || act.note || 'Recorded interaction',
          act.createdBy?.name || 'System'
        ];

        const isZebra = actIdx % 2 === 1;
        row.eachCell((cell) => {
          cell.font = dataFont;
          cell.border = thinBorder;
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
          if (isZebra) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
          }
        });
        row.height = 20;
      });

      activitySheet.columns = [
        { key: 'A', width: 22 },
        { key: 'B', width: 18 },
        { key: 'C', width: 50 },
        { key: 'D', width: 20 }
      ];
    }

    // Set Response Headers and Stream XLSX File
    const safeCustomerName = (customer.name || 'Customer').replace(/[^a-zA-Z0-9_-]/g, '_');
    const todayIso = new Date().toISOString().split('T')[0];
    const filename = `Customer_Report_${safeCustomerName}_${todayIso}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error('Error exporting customer excel report:', error);
    if (!res.headersSent) {
      return res.status(500).json({ message: 'Server error generating customer excel export' });
    }
  }
};

// DELETE /api/customers/:id
const deleteCustomer = async (req, res) => {
  try {
    const { id } = req.params;

    const customer = await Customer.findById(id);
    if (!customer) {
      return res.status(404).json({ message: 'Customer not found' });
    }

    await customer.softDelete(req.user.id);

    await Activity.create({
      relatedType: 'customer',
      relatedId: customer._id,
      type: 'status_change',
      description: `Customer ${customer.name} soft deleted`,
      createdBy: req.user.id
    });

    return res.json({ message: 'Customer deleted successfully' });
  } catch (error) {
    console.error('Error deleting customer:', error);
    return res.status(500).json({ message: 'Server error deleting customer' });
  }
};

module.exports = {
  getCustomers,
  createCustomer,
  getCustomerById,
  getCustomerSummary,
  getCustomerOrders,
  getCustomerTimeline,
  updateCustomer,
  deleteCustomer,
  exportCustomerExcel,
  exportAllCustomersExcel,
  importCustomersExcel
};
