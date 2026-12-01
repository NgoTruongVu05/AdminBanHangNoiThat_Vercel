import { fetchTables, insertRecord, updateRecord, deleteRecord } from "./apiClient.js";
import { cached, date, field, moneyText, invalidate } from "./modelUtils.js";

export async function getOrders() {
  return cached("orders", async () => {
    const raw = await fetchTables(["HOADON", "KHACHHANG", "NHANVIEN"]);
    const customers = raw.KHACHHANG || [];
    const staff = raw.NHANVIEN || [];
    return (raw.HOADON || []).map(item => {
      const customer = customers.find(entry =>
        String(field(entry, "id_khachHang")) === String(field(item, "id_khachHang"))
      );
      const trangThai = Number(field(item, "trangThai") ?? 1);
      const employee = staff.find(entry =>
        String(field(entry, "cccd")) === String(field(item, "cccd_nhanVien"))
      );
      const statusText = orderStatusText(trangThai);
      const promotionId = field(item, "id_maCTKM");
      const voucherId = field(item, "id_voucher");
      const hasPromotion = [promotionId, voucherId].some(value =>
        value != null && String(value).trim() !== "" && String(value).trim() !== "0"
      );
      return [
        `HD${field(item, "id_hoaDon")}`,
        field(customer || {}, "hoTen") || "Khách hàng",
        date(field(item, "ngayDat")),
        moneyText(field(item, "tongTien")),
        moneyText(field(item, "thanhTien") ?? field(item, "tongTien")),
        statusText,
        field(item, "id_hoaDon"),
        trangThai,
        field(employee || {}, "hoTen") || "Chưa phân công",
        date(field(item, "ngayGiao")),
        hasPromotion
      ];
    });
  });
}

export async function createOrder(record) {
  const customerId = record.customerId;
  const employeeId = record.employeeId;
  const dateParts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  const orderDate = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
  if (customerId == null || String(customerId).trim() === "") throw new Error("Vui lòng chọn khách hàng.");
  if (employeeId == null || String(employeeId).trim() === "") throw new Error("Không xác định được nhân viên đang đăng nhập.");
  if (!Array.isArray(record.items) || record.items.length === 0) throw new Error("Vui lòng thêm ít nhất một sản phẩm.");

  const quantities = new Map();
  for (const item of record.items) {
    const productId = item.productId;
    const quantity = Number(item.quantity);
    if (productId == null || String(productId).trim() === "") throw new Error("Vui lòng chọn sản phẩm.");
    if (!Number.isInteger(quantity) || quantity <= 0) throw new Error("Số lượng phải là số nguyên lớn hơn 0.");
    const key = String(productId);
    const existing = quantities.get(key);
    quantities.set(key, { productId, quantity: (existing?.quantity || 0) + quantity });
  }

  const raw = await fetchTables(["KHACHHANG", "DIACHIGIAOHANG", "SANPHAM"]);
  const customer = (raw.KHACHHANG || []).find(item =>
    String(field(item, "id_khachHang")) === String(customerId)
  );
  if (!customer) throw new Error("Không tìm thấy khách hàng đã chọn.");
  const addressId = record.addressId == null || String(record.addressId).trim() === "" ? null : record.addressId;
  if (addressId != null && !(raw.DIACHIGIAOHANG || []).some(item =>
    String(field(item, "id_diaChi")) === String(addressId) &&
    String(field(item, "id_khachHang")) === String(customerId)
  )) {
    throw new Error("Địa chỉ giao hàng không thuộc khách hàng đã chọn.");
  }

  const products = raw.SANPHAM || [];
  const items = [...quantities.values()].map(item => {
    const product = products.find(entry =>
      String(field(entry, "id_sanPham")) === String(item.productId)
    );
    if (!product || Number(field(product, "trangThai") ?? 1) === 0 || Number(field(product, "isDeleted") ?? 0) === 1) {
      throw new Error("Sản phẩm đã chọn không còn kinh doanh.");
    }
    const stock = Number(field(product, "soLuong") || 0);
    if (stock < item.quantity) {
      throw new Error(`Sản phẩm ${field(product, "tenSanPham") || item.productId} không đủ tồn kho.`);
    }
    const price = Number(field(product, "donGia") || 0);
    if (!Number.isFinite(price) || price <= 0) throw new Error("Đơn giá sản phẩm không hợp lệ.");
    return {
      productId: field(product, "id_sanPham"),
      productName: field(product, "tenSanPham") || item.productId,
      quantity: item.quantity,
      price,
      stock,
      lineTotal: price * item.quantity
    };
  });
  const total = items.reduce((sum, item) => sum + item.lineTotal, 0);
  let promotionData = null;
  if (record.promotion) {
    const selection = record.promotion;
    if (!["invoice", "voucher"].includes(selection.type) || selection.programId == null) {
      throw new Error("Khuyến mãi đã chọn không hợp lệ.");
    }
    const promotionRaw = await fetchTables(["CHUONGTRINHKHUYENMAI", "KMTHEOHD", "KMTHEOVOUCHER"]);
    const program = (promotionRaw.CHUONGTRINHKHUYENMAI || []).find(item =>
      String(field(item, "id_maCTKM")) === String(selection.programId)
    );
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date());
    if (
      !program ||
      Number(field(program, "trangThai") ?? 1) === 0 ||
      Number(field(program, "isDeleted") ?? 0) === 1 ||
      date(field(program, "ngayBD")) > today ||
      date(field(program, "ngayKT")) < today
    ) {
      throw new Error("Khuyến mãi đã chọn không còn hiệu lực.");
    }

    if (selection.type === "invoice") {
      const rules = (promotionRaw.KMTHEOHD || []).filter(item =>
        String(field(item, "id_maCTKM")) === String(selection.programId) &&
        Number(field(item, "trangThai") ?? field(program, "trangThai") ?? 1) !== 0
      );
      const eligibleRule = rules
        .filter(item => Number(field(item, "mucTienKM") || 0) <= total)
        .sort((a, b) => Number(field(b, "mucTienKM") || 0) - Number(field(a, "mucTienKM") || 0))[0];
      if (!eligibleRule) {
        const minimum = rules.reduce((lowest, item) =>
          Math.min(lowest, Number(field(item, "mucTienKM") || 0)), Infinity
        );
        if (!Number.isFinite(minimum)) throw new Error("Khuyến mãi theo hóa đơn không còn khả dụng.");
        throw new Error(`Tổng hóa đơn chưa đạt mức tối thiểu ${minimum} ₫ để áp dụng khuyến mãi.`);
      }
      promotionData = {
        type: "invoice",
        programId: selection.programId,
        percent: Number(field(eligibleRule, "phanTram"))
      };
    } else {
      const voucher = (promotionRaw.KMTHEOVOUCHER || []).find(item =>
        String(field(item, "id_maCTKM")) === String(selection.programId) &&
        String(field(item, "id_voucher")) === String(selection.voucherId)
      );
      if (!voucher || Number(field(voucher, "trangThai") ?? field(program, "trangThai") ?? 1) === 0) {
        throw new Error("Voucher đã chọn không còn hiệu lực.");
      }
      const remaining = Number(field(voucher, "soLuongHienTai") ?? field(voucher, "soLuong") ?? 0);
      if (remaining <= 0) throw new Error("Voucher đã hết lượt sử dụng.");
      promotionData = {
        type: "voucher",
        programId: selection.programId,
        voucherId: selection.voucherId,
        percent: Number(field(voucher, "phanTram")),
        remaining,
        voucher
      };
    }
    if (!Number.isFinite(promotionData.percent) || promotionData.percent <= 0 || promotionData.percent > 100) {
      throw new Error("Mức giảm của khuyến mãi không hợp lệ.");
    }
  }
  const discount = promotionData ? Math.round(total * promotionData.percent / 100) : 0;
  const payableTotal = Math.max(0, total - discount);
  const reservedItems = [];
  let reservedVoucher = null;
  let orderId = null;

  try {
    for (const item of items) {
      const updated = await updateRecord("SANPHAM", {
        id_sanPham: item.productId,
        soLuong: item.stock
      }, {
        soLuong: item.stock - item.quantity
      });
      if (!Array.isArray(updated) || updated.length === 0) {
        throw new Error(`Tồn kho sản phẩm ${item.productName} vừa thay đổi. Hãy tải lại và thử lại.`);
      }
      reservedItems.push(item);
    }
    if (promotionData?.type === "voucher") {
      const voucherMatch = {
        id_maCTKM: promotionData.programId,
        id_voucher: promotionData.voucherId
      };
      const currentRemaining = field(promotionData.voucher, "soLuongHienTai");
      if (currentRemaining != null) voucherMatch.soLuongHienTai = currentRemaining;
      const updatedVoucher = await updateRecord("KMTHEOVOUCHER", voucherMatch, {
        soLuongHienTai: promotionData.remaining - 1
      });
      if (!Array.isArray(updatedVoucher) || updatedVoucher.length === 0) {
        throw new Error("Voucher vừa được sử dụng hết. Hãy tải lại và thử lại.");
      }
      reservedVoucher = {
        programId: promotionData.programId,
        voucherId: promotionData.voucherId,
        remaining: promotionData.remaining
      };
    }

    const inserted = await insertRecord("HOADON", {
      ID_khachHang: customerId,
      CCCD_nhanVien: employeeId,
      ngayDat: orderDate,
      ngayGiao: null,
      ID_diaChiGiaoHang: addressId,
      tongTien: total,
      thanhTien: payableTotal,
      trangThai: 2,
      ID_maCTKM: promotionData?.programId ?? null,
      ID_voucher: promotionData?.type === "voucher" ? promotionData.voucherId : null
    });
    const row = Array.isArray(inserted) ? inserted[0] : inserted;
    orderId = field(row || {}, "id_hoaDon");
    if (orderId == null) throw new Error("Không lấy được mã hóa đơn vừa tạo.");

    for (const item of items) {
      await insertRecord("CHITIETHOADON", {
        ID_hoaDon: orderId,
        ID_sanPham: item.productId,
        soLuong: item.quantity,
        donGia: item.price,
        thanhTien: item.lineTotal
      });
    }
  } catch (error) {
    const rollbackErrors = [];
    if (orderId != null) {
      try { await deleteRecord("CHITIETHOADON", { id_hoaDon: orderId }); }
      catch (rollbackError) { rollbackErrors.push(rollbackError.message); }
      try { await deleteRecord("HOADON", { id_hoaDon: orderId }); }
      catch (rollbackError) { rollbackErrors.push(rollbackError.message); }
    }
    if (reservedVoucher) {
      try {
        const restored = await updateRecord("KMTHEOVOUCHER", {
          id_maCTKM: reservedVoucher.programId,
          id_voucher: reservedVoucher.voucherId,
          soLuongHienTai: reservedVoucher.remaining - 1
        }, {
          soLuongHienTai: reservedVoucher.remaining
        });
        if (!Array.isArray(restored) || restored.length === 0) {
          rollbackErrors.push(`Không thể khôi phục số lượng voucher ${reservedVoucher.voucherId}.`);
        }
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError.message);
      }
    }
    for (const item of reservedItems.reverse()) {
      try {
        const restored = await updateRecord("SANPHAM", {
          id_sanPham: item.productId,
          soLuong: item.stock - item.quantity
        }, {
          soLuong: item.stock
        });
        if (!Array.isArray(restored) || restored.length === 0) {
          rollbackErrors.push(`Không thể khôi phục tồn kho sản phẩm ${item.productName}.`);
        }
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError.message);
      }
    }
    invalidate("orders");
    invalidate("customers");
    invalidate("products");
    invalidate("promotions");
    if (rollbackErrors.length) {
      throw new Error(`${error.message} Không thể hoàn tác đầy đủ: ${rollbackErrors.join(" ")}`);
    }
    throw error;
  }

  invalidate("orders");
  invalidate("customers");
  invalidate("products");
  if (reservedVoucher) invalidate("promotions");
  return orderId;
}

export async function getOrderById(orderId) {
  const raw = await fetchTables([
    "HOADON", "KHACHHANG", "NHANVIEN", "DIACHIGIAOHANG",
    "CHUONGTRINHKHUYENMAI", "KMTHEOHD", "KMTHEOVOUCHER"
  ]);
  const orders = raw.HOADON || [];
  const customers = raw.KHACHHANG || [];
  const staff = raw.NHANVIEN || [];
  const addresses = raw.DIACHIGIAOHANG || [];
  const programs = raw.CHUONGTRINHKHUYENMAI || [];
  const invoicePromotions = raw.KMTHEOHD || [];
  const voucherPromotions = raw.KMTHEOVOUCHER || [];
  const item = orders.find(entry => String(field(entry, "id_hoaDon")) === String(orderId));
  if (!item) return null;
  const customer = customers.find(entry =>
    String(field(entry, "id_khachHang")) === String(field(item, "id_khachHang"))
  );
  const employee = staff.find(entry =>
    String(field(entry, "cccd")) === String(field(item, "cccd_nhanVien"))
  );
  const address = addresses.find(entry =>
    String(field(entry, "id_diaChi")) === String(field(item, "id_diaChiGiaoHang"))
  );
  const trangThai = Number(field(item, "trangThai") ?? 1);
  const statusText = orderStatusText(trangThai);
  const programId = field(item, "id_maCTKM");
  const voucherId = field(item, "id_voucher");
  const total = Number(field(item, "tongTien") || 0);
  const hasVoucher = voucherId != null && String(voucherId).trim() !== "" && String(voucherId).trim() !== "0";
  const matchingInvoicePromotions = invoicePromotions.filter(entry =>
    String(field(entry, "id_maCTKM")) === String(programId)
  );
  const invoicePromotion = hasVoucher ? null : matchingInvoicePromotions
    .filter(entry => Number(field(entry, "mucTienKM") || 0) <= total)
    .sort((a, b) => Number(field(b, "mucTienKM") || 0) - Number(field(a, "mucTienKM") || 0))[0]
    || matchingInvoicePromotions[0];
  const voucherPromotion = hasVoucher ? voucherPromotions.find(entry =>
    String(field(entry, "id_voucher")) === String(voucherId) &&
    String(field(entry, "id_maCTKM")) === String(programId)
  ) : null;
  const program = programs.find(entry =>
    String(field(entry, "id_maCTKM")) === String(programId)
  );
  const promotionLabels = [];
  if (invoicePromotion) {
    promotionLabels.push(`CTKM hóa đơn: ${field(program || {}, "tenCTKM") || programId} (-${field(invoicePromotion, "phanTram") || 0}%)`);
  }
  if (voucherPromotion) {
    promotionLabels.push(`Voucher: ${voucherId} (-${field(voucherPromotion, "phanTram") || 0}%)`);
  }
  const payableTotal = Number(field(item, "thanhTien") ?? total);
  return {
    rawId: field(item, "id_hoaDon"),
    id: `HD${field(item, "id_hoaDon")}`,
    date: date(field(item, "ngayDat")),
    deliveryDate: date(field(item, "ngayGiao")),
    address: address ? [field(address, "duong")].filter(Boolean).join(", ") : "",
    customerName: field(customer || {}, "hoTen") || "Khách hàng",
    employeeName: field(employee || {}, "hoTen") || "",
    total,
    payableTotal,
    promotionAmount: Math.max(0, total - payableTotal),
    promotionLabels,
    statusText,
    trangThai
  };
}

function orderStatusText(status) {
  return ({ 0: "Đã hủy", 1: "Chờ duyệt", 2: "Đã duyệt", 3: "Hoàn thành" })[status] || "Không xác định";
}

export async function getOrderDetails(orderId) {
  const raw = await fetchTables(["CHITIETHOADON", "SANPHAM"]);
  const details = raw.CHITIETHOADON || [];
  const products = raw.SANPHAM || [];
  return details
    .filter(detail => String(field(detail, "id_hoaDon")) === String(orderId))
    .map(detail => {
      const product = products.find(entry =>
        String(field(entry, "id_sanPham")) === String(field(detail, "id_sanPham"))
      );
      return {
        ID_sanPham: field(detail, "id_sanPham"),
        productName: field(product || {}, "tenSanPham") || "",
        soLuong: Number(field(detail, "soLuong") || 0),
        donGia: Number(field(detail, "donGia") || 0),
        thanhTien: Number(field(detail, "thanhTien") || 0)
      };
    });
}

export async function cancelOrder(orderId) {
  const raw = await fetchTables(["HOADON"]);
  const orders = raw.HOADON || [];
  const item = orders.find(entry => String(field(entry, "id_hoaDon")) === String(orderId));
  if (!item) throw new Error("Không tìm thấy hóa đơn.");
  const trangThai = Number(field(item, "trangThai") ?? 1);
  if (![1, 2].includes(trangThai)) {
    throw new Error("Chỉ được hủy hóa đơn đang chờ duyệt hoặc đã duyệt; hóa đơn hoàn thành không thể hủy.");
  }

  // Mark first with a status guard so repeated requests cannot restore stock twice.
  const canceled = await updateRecord("HOADON", { id_hoaDon: orderId, trangThai }, { trangThai: 0 });
  if (!Array.isArray(canceled) || canceled.length === 0) {
    throw new Error("Hóa đơn đã được cập nhật. Tải lại danh sách rồi thử lại.");
  }

  invalidate("orders");
  invalidate("customers");
  try {
    const detailRaw = await fetchTables(["CHITIETHOADON", "SANPHAM"]);
    const details = detailRaw.CHITIETHOADON || [];
    const products = detailRaw.SANPHAM || [];
    const quantitiesByProduct = new Map();
    for (const detail of details.filter(entry => String(field(entry, "id_hoaDon")) === String(orderId))) {
      const productId = String(field(detail, "id_sanPham"));
      quantitiesByProduct.set(productId, (quantitiesByProduct.get(productId) || 0) + Number(field(detail, "soLuong") || 0));
    }
    for (const [productId, orderedQuantity] of quantitiesByProduct) {
      const product = products.find(entry => String(field(entry, "id_sanPham")) === productId);
      if (!product) continue;
      const currentStock = Number(field(product, "soLuong") || 0);
      await updateRecord("SANPHAM", { id_sanPham: field(product, "id_sanPham") }, {
        soLuong: currentStock + orderedQuantity
      });
    }
  } catch (error) {
    throw new Error(`Hóa đơn đã được hủy nhưng có lỗi khi hoàn kho: ${error.message}`);
  } finally {
    invalidate("orders");
    invalidate("customers");
    invalidate("products");
  }
}

export async function approveOrder(orderId, employeeId) {
  if (employeeId === null || employeeId === undefined || String(employeeId).trim() === "") {
    throw new Error("Không xác định được nhân viên đang đăng nhập.");
  }
  const raw = await fetchTables(["HOADON"]);
  const orders = raw.HOADON || [];
  const item = orders.find(entry => String(field(entry, "id_hoaDon")) === String(orderId));
  if (!item) throw new Error("Không tìm thấy hóa đơn.");
  const trangThai = Number(field(item, "trangThai") ?? 1);
  if (trangThai !== 1) throw new Error("Chỉ được duyệt hóa đơn đang chờ duyệt.");

  const updated = await updateRecord("HOADON", { id_hoaDon: orderId, trangThai: 1 }, {
    trangThai: 2,
    cccd_nhanVien: employeeId
  });
  if (!Array.isArray(updated) || updated.length === 0) {
    throw new Error("Hóa đơn đã được cập nhật. Tải lại danh sách rồi thử lại.");
  }

  invalidate("orders");
  invalidate("customers");
  return true;
}

export async function updateOrderDeliveryDate(orderId, deliveryDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(deliveryDate || ""))) {
    throw new Error("Vui lòng chọn ngày giao hợp lệ.");
  }
  const [year, month, day] = deliveryDate.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== deliveryDate) {
    throw new Error("Ngày giao không hợp lệ.");
  }
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
  if (deliveryDate < today) {
    throw new Error("Ngày giao phải từ hôm nay trở đi.");
  }
  const raw = await fetchTables(["HOADON"]);
  const item = (raw.HOADON || []).find(entry => String(field(entry, "id_hoaDon")) === String(orderId));
  if (!item) throw new Error("Không tìm thấy hóa đơn.");
  if (Number(field(item, "trangThai") ?? 1) !== 2) {
    throw new Error("Chỉ có thể cập nhật ngày giao cho hóa đơn đã duyệt.");
  }
  const updated = await updateRecord("HOADON", { id_hoaDon: orderId, trangThai: 2 }, {
    ngayGiao: deliveryDate,
    trangThai: 3
  });
  if (!Array.isArray(updated) || updated.length === 0) {
    throw new Error("Hóa đơn đã được cập nhật. Tải lại danh sách rồi thử lại.");
  }
  invalidate("orders");
  invalidate("customers");
  return true;
}
