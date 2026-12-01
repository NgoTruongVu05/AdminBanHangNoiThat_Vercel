import { bindDomSearch, showConfirmModal, showAlertModal, showLoadingModal, escapeHtml, materialIcon } from "./shared.js";
import { getOrders, createOrder, approveOrder, cancelOrder, getOrderById, getOrderDetails, updateOrderDeliveryDate } from "../models/ordersModel.js";
import { getAuthenticatedAccount } from "./authController.js";
import { fetchTables } from "../models/apiClient.js";
import { field } from "../models/modelUtils.js";
import { getOrderCustomerOptions } from "../models/customersModel.js";
import { getProductOptions } from "../models/productsModel.js";
import { getOrderPromotionOptions } from "../models/promotionsModel.js";

const escape = value => String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#039;" }[character]));

export async function initOrders(query, onQueryChange) {
  const orders = await getOrders();
  const parseMoney = value => {
    const normalized = String(value ?? "").replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", ".");
    const amount = Number(normalized);
    return Number.isFinite(amount) ? amount : 0;
  };
  const orderData = orders.map(item => ({
    code: item[0],
    customer: item[1],
    date: item[2],
    amount: item[3],
    amountValue: parseMoney(item[3]),
    status: item[5],
    employee: item[8],
    hasPromotion: Boolean(item[10])
  }));
  document.querySelector("#orders-body").innerHTML = orders.map((item, index) => {
    const trangThai = Number(item[7]);
    const tagClass = trangThai === 3 ? "green" : trangThai === 0 ? "locked" : trangThai === 2 ? "blue" : "warn";
    const canCancel = [1, 2].includes(trangThai);
    return `<tr data-row-index="${index}" data-order-id="${escape(item[6])}"><td class="code">${escape(item[0])}</td><td class="mono">${escape(item[2])}</td><td class="mono">${escape(item[9] || "—")}</td><td class="money">${escape(item[3])}</td><td class="money payable">${escape(item[4])}</td><td><span class="tag ${tagClass}">${escape(item[5])}</span></td><td class="actions">${trangThai === 1 ? `<button type="button" class="icon-btn success" title="Duyệt hóa đơn" data-order-approve="${index}">${materialIcon("check_circle")}</button>` : ""}${canCancel ? `<button type="button" class="icon-btn danger" title="Hủy hóa đơn" data-order-cancel="${index}">${materialIcon("cancel")}</button>` : `<span class="muted">—</span>`}</td></tr>`;
  }).join("");
  const count = document.querySelector("#orders-count");
  if (count) count.textContent = `${orders.length} hóa đơn`;
  document.querySelectorAll("#orders-body tr").forEach((row, index) => {
    row.dataset.search = `${orders[index][0]} ${orders[index][1]}`.toLowerCase();
  });
  const orderFilter = document.querySelector("#order-filter");
  if (orderFilter) {
    const current = orderFilter.value;
    const values = ["Chờ duyệt", "Đã duyệt", "Hoàn thành", "Đã hủy"];
    orderFilter.innerHTML = `<option value="">Tất cả trạng thái</option>` + values.map(value => `<option value="${escape(value)}">${escape(value)}</option>`).join("");
    if ([...orderFilter.options].some(option => option.value === current)) orderFilter.value = current;
    else orderFilter.value = "";
  }
  const advancedInputs = {
    customer: document.querySelector("#order-customer-search"),
    employee: document.querySelector("#order-employee-search"),
    fromDate: document.querySelector("#order-date-from"),
    toDate: document.querySelector("#order-date-to"),
    minAmount: document.querySelector("#order-amount-min"),
    maxAmount: document.querySelector("#order-amount-max"),
    promotion: document.querySelector("#order-promotion-filter")
  };
  const applyOrderSearch = bindDomSearch({
    initialQuery: query,
    rowSelector: "#orders-body tr",
    onQueryChange,
    fields: { date: "Ngày đặt", amount: "Tổng tiền" },
    defaultKeys: ["code"],
    defaultLabel: "Mã hóa đơn",
    getFieldValue: (index, field) => orderData[index]?.[field],
    sideFilters: [{ selector: "#order-filter", getValue: (row, rowIndex) => orderData[rowIndex]?.status }],
    rowFilter: (_, rowIndex) => {
      const order = orderData[rowIndex];
      if (!order) return true;
      const customer = advancedInputs.customer?.value.trim().toLocaleLowerCase() || "";
      const employee = advancedInputs.employee?.value.trim().toLocaleLowerCase() || "";
      const fromDate = advancedInputs.fromDate?.value || "";
      const toDate = advancedInputs.toDate?.value || "";
      const minAmount = advancedInputs.minAmount?.value;
      const maxAmount = advancedInputs.maxAmount?.value;
      const promotion = advancedInputs.promotion?.value || "";

      if (customer && !String(order.customer || "").toLocaleLowerCase().includes(customer)) return false;
      if (employee && !String(order.employee || "").toLocaleLowerCase().includes(employee)) return false;
      if (fromDate && (!order.date || order.date < fromDate)) return false;
      if (toDate && (!order.date || order.date > toDate)) return false;
      if (minAmount !== "" && minAmount != null && order.amountValue < Number(minAmount)) return false;
      if (maxAmount !== "" && maxAmount != null && order.amountValue > Number(maxAmount)) return false;
      if (promotion === "with" && !order.hasPromotion) return false;
      if (promotion === "without" && order.hasPromotion) return false;
      return true;
    },
    onFilter: (_query, visible, total) => {
      if (count) count.textContent = visible === total ? `${total} hóa đơn` : `${visible} / ${total} hóa đơn`;
    }
  });
  document.querySelectorAll(".advanced-order-filter").forEach(input => {
    input.addEventListener("input", () => applyOrderSearch(document.querySelector("#search")?.value || ""));
    input.addEventListener("change", () => applyOrderSearch(document.querySelector("#search")?.value || ""));
  });
  document.querySelector("#clear-order-advanced")?.addEventListener("click", () => {
    Object.values(advancedInputs).forEach(input => { if (input) input.value = ""; });
    applyOrderSearch(document.querySelector("#search")?.value || "");
  });

  document.querySelectorAll("#orders-body tr").forEach(card => {
    const index = Number(card.dataset.rowIndex);
    card.onclick = event => {
      if (event.target.closest("button")) return;
      openViewOrder(orders[index]).catch(error => showAlertModal(`Không thể xem chi tiết: ${error.message}`, "error"));
    };
  });

  document.querySelectorAll("#orders-body [data-order-cancel]").forEach(button => button.onclick = event => {
    event.stopPropagation();
    openCancelOrder(orders[Number(button.dataset.orderCancel)]);
  });
  document.querySelectorAll("#orders-body [data-order-approve]").forEach(button => button.onclick = event => {
    event.stopPropagation();
    openApproveOrder(orders[Number(button.dataset.orderApprove)]);
  });

}

async function getCurrentEmployeeId() {
  const account = getAuthenticatedAccount();
  let employeeId = account?.employeeId;
  if (employeeId === null || employeeId === undefined || String(employeeId).trim() === "") {
    const raw = await fetchTables(["DANGNHAP", "NHANVIEN"], { accountType: "NHANVIEN" });
    const login = (raw.DANGNHAP || []).find(item =>
      String(field(item, "tenDangNhap") || "").toLowerCase() === String(account?.username || "").toLowerCase()
    );
    employeeId = field(login || {}, "cccd_nhanVien");
  }
  if (employeeId === null || employeeId === undefined || String(employeeId).trim() === "") {
    throw new Error("Không xác định được nhân viên đang đăng nhập.");
  }
  return employeeId;
}

export async function openAddOrder() {
  const closeLoading = showLoadingModal("Đang mở biểu mẫu hóa đơn…");
  let customers, products, promotions;
  try {
    [customers, products, promotions] = await Promise.all([
      getOrderCustomerOptions(),
      getProductOptions(),
      getOrderPromotionOptions()
    ]);
  } finally { closeLoading(); }

  const availableProducts = products.filter(product => product.stock > 0 && product.isDeleted !== 1);
  if (!customers.length) throw new Error("Không có khách hàng đang hoạt động để tạo hóa đơn.");
  if (!availableProducts.length) throw new Error("Không có sản phẩm còn hàng để tạo hóa đơn.");

  const currentDate = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).format(new Date());
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <form class="modal" style="max-width:780px;">
      <h2>Tạo hóa đơn cho khách</h2>
      <div class="form-row"><label>Khách hàng</label><select name="customerId" required><option value="">Chọn khách hàng</option>${customers.map(customer =>
        `<option value="${escapeHtml(customer.value)}">${escapeHtml(customer.label)}</option>`
      ).join("")}</select></div>
      <div class="form-row"><label>Ngày đặt</label><span>${escapeHtml(currentDate)}</span></div>
      <div class="form-row"><label>Sản phẩm</label>
        <div style="display:grid;grid-template-columns:2fr 1fr 1fr auto;gap:8px;margin-bottom:4px;font-weight:600;">
          <div>Sản phẩm</div><div>Số lượng</div><div>Đơn giá</div><div></div>
        </div>
        <div id="order-items"></div>
        <button type="button" class="btn alt" id="add-order-item">Thêm sản phẩm</button>
      </div>
      <div class="form-row"><label>Khuyến mãi</label>
        <select id="order-promotion">
          <option value="">Không áp dụng</option>
          ${promotions.map(promotion => `<option value="${escapeHtml(promotion.value)}">${escapeHtml(promotion.label)}</option>`).join("")}
        </select>
        <small id="order-promotion-message" class="order-promotion-message"></small>
      </div>
      <div class="order-create-summary">
        <div><span>Tạm tính</span><strong id="order-create-subtotal">0 ₫</strong></div>
        <div><span>Tiền khuyến mãi</span><strong id="order-create-discount">0 ₫</strong></div>
        <div class="order-create-total"><span>Thành tiền</span><strong id="order-create-total">0 ₫</strong></div>
      </div>
      <div class="modal-actions"><button type="button" class="btn alt" data-cancel>Hủy</button><button class="btn" type="submit">Lưu hóa đơn</button></div>
    </form>`;
  document.body.append(backdrop);
  const form = backdrop.querySelector("form");
  const itemsContainer = backdrop.querySelector("#order-items");
  const formatMoney = value => `${new Intl.NumberFormat("vi-VN").format(value)} ₫`;

  const selectedProductIds = exclude => new Set(
    [...itemsContainer.querySelectorAll('select[name="productId"]')]
      .filter(select => select !== exclude)
      .map(select => select.value)
      .filter(Boolean)
  );
  const updateProductOptions = select => {
    const current = select.value;
    const selected = selectedProductIds(select);
    select.innerHTML = `<option value="">Chọn sản phẩm</option>` + availableProducts
      .filter(product => !selected.has(String(product.value)))
      .map(product => `<option value="${escapeHtml(product.value)}" data-price="${escapeHtml(product.price)}" data-stock="${escapeHtml(product.stock)}" ${String(product.value) === String(current) ? "selected" : ""}>${escapeHtml(product.label)} (tồn ${escapeHtml(product.stock)})</option>`)
      .join("");
    select.value = current;
  };
  const promotionSelect = backdrop.querySelector("#order-promotion");
  const promotionMessage = backdrop.querySelector("#order-promotion-message");
  const updateTotal = () => {
    let subtotal = 0;
    itemsContainer.querySelectorAll(".order-item-row").forEach(row => {
      const select = row.querySelector('select[name="productId"]');
      const quantity = Number(row.querySelector('input[name="quantity"]').value);
      const option = select.selectedOptions[0];
      const price = Number(option?.dataset.price || 0);
      row.querySelector("[data-unit-price]").textContent = price ? formatMoney(price) : "—";
      if (Number.isInteger(quantity) && quantity > 0) subtotal += price * quantity;
    });
    const promotion = promotions.find(item => item.value === promotionSelect.value);
    let discount = 0;
    let eligibleRule = null;
    promotionMessage.textContent = "";
    if (promotion?.type === "invoice") {
      eligibleRule = promotion.rules
        .filter(rule => subtotal >= rule.minTotal)
        .sort((a, b) => b.minTotal - a.minTotal)[0] || null;
      if (eligibleRule) discount = Math.round(subtotal * eligibleRule.phanTram / 100);
      else if (promotion.rules.length) {
        const minimum = promotion.rules[0].minTotal;
        promotionMessage.textContent = `Chưa đạt mức tối thiểu ${formatMoney(minimum)} để áp dụng.`;
      }
    } else if (promotion?.type === "voucher") {
      discount = Math.round(subtotal * promotion.phanTram / 100);
    }
    backdrop.querySelector("#order-create-subtotal").textContent = formatMoney(subtotal);
    backdrop.querySelector("#order-create-discount").textContent = formatMoney(discount);
    backdrop.querySelector("#order-create-total").textContent = formatMoney(Math.max(0, subtotal - discount));
    return { promotion, eligibleRule };
  };
  const refreshProductOptions = () => {
    itemsContainer.querySelectorAll('select[name="productId"]').forEach(updateProductOptions);
    updateTotal();
  };
  const addItemRow = () => {
    const row = document.createElement("div");
    row.className = "order-item-row";
    row.style.cssText = "display:grid;grid-template-columns:2fr 1fr 1fr auto;gap:8px;margin-bottom:8px;align-items:center;";
    row.innerHTML = `<select name="productId" required></select><input name="quantity" type="number" min="1" step="1" value="1" required><span data-unit-price>—</span><button type="button" class="icon-btn danger" data-remove aria-label="Xóa sản phẩm">×</button>`;
    const select = row.querySelector('select[name="productId"]');
    select.addEventListener("change", refreshProductOptions);
    row.querySelector('input[name="quantity"]').addEventListener("input", updateTotal);
    row.querySelector("[data-remove]").addEventListener("click", () => {
      if (itemsContainer.querySelectorAll(".order-item-row").length > 1) {
        row.remove();
        refreshProductOptions();
      }
    });
    itemsContainer.append(row);
    updateProductOptions(select);
    updateTotal();
  };

  addItemRow();
  backdrop.querySelector("#add-order-item").addEventListener("click", addItemRow);
  promotionSelect.addEventListener("change", updateTotal);
  const close = () => backdrop.remove();
  backdrop.querySelector("[data-cancel]").onclick = close;
  backdrop.onclick = event => { if (event.target === backdrop) close(); };
  form.onsubmit = async event => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const items = [];
      itemsContainer.querySelectorAll(".order-item-row").forEach(row => {
        const productId = row.querySelector('select[name="productId"]').value;
        const quantity = Number(row.querySelector('input[name="quantity"]').value);
        if (!productId) throw new Error("Vui lòng chọn sản phẩm.");
        if (!Number.isInteger(quantity) || quantity <= 0) throw new Error("Số lượng phải là số nguyên lớn hơn 0.");
        items.push({ productId: Number(productId), quantity });
      });
      const customerId = form.querySelector('[name="customerId"]').value;
      const customer = customers.find(item => String(item.value) === String(customerId));
      if (!customer) throw new Error("Vui lòng chọn khách hàng.");
      const { promotion, eligibleRule } = updateTotal();
      if (promotion?.type === "invoice" && !eligibleRule) {
        throw new Error("Tổng hóa đơn chưa đạt mức tối thiểu để áp dụng khuyến mãi.");
      }
      const employeeId = await getCurrentEmployeeId();
      await createOrder({
        customerId: Number(customerId),
        employeeId,
        addressId: customer.addressId,
        promotion: promotion ? {
          type: promotion.type,
          programId: promotion.programId,
          voucherId: promotion.voucherId
        } : null,
        items
      });
      close();
      document.dispatchEvent(new CustomEvent("data-added"));
      showAlertModal("Đã tạo hóa đơn thành công.", "success");
    } catch (error) {
      submit.disabled = false;
      console.error("Không thể tạo hóa đơn:", error);
      showAlertModal(`Không thể tạo hóa đơn: ${error.message}`, "error");
    }
  };
}

export async function openApproveOrder(order) {
  if (!order || Number(order[7]) !== 1) {
    showAlertModal("Chỉ được duyệt hóa đơn đang chờ duyệt.", "error");
    return;
  }
  const ok = await showConfirmModal("Bạn có chắc muốn duyệt hóa đơn này?");
  if (!ok) return;
  try {
    const employeeId = await getCurrentEmployeeId();
    await approveOrder(order[6], employeeId);
    document.dispatchEvent(new CustomEvent("data-added"));
    showAlertModal("Đã duyệt hóa đơn thành công.", "success");
  } catch (error) {
    console.error("Không thể duyệt hóa đơn:", error);
    showAlertModal(`Không thể duyệt hóa đơn: ${error.message}`, "error");
  }
}

export async function openCancelOrder(order) {
  if (!order || ![1, 2].includes(Number(order[7]))) {
    showAlertModal("Chỉ được hủy hóa đơn đang chờ duyệt hoặc đã duyệt. Hóa đơn hoàn thành không thể hủy.", "error");
    return;
  }
  const ok = await showConfirmModal("Bạn có chắc muốn hủy hóa đơn này?");
  if (!ok) return;
  try {
    await cancelOrder(order[6]);
    document.dispatchEvent(new CustomEvent("data-added"));
    showAlertModal("Đã hủy hóa đơn thành công.", "success");
  } catch (error) {
    console.error("Không thể hủy hóa đơn:", error);
    document.dispatchEvent(new CustomEvent("data-added"));
    showAlertModal(`Không thể hủy hóa đơn: ${error.message}`, "error");
  }
}

export async function openViewOrder(order) {
  const detailPanel = document.getElementById("order-detail-panel");
  if (!detailPanel) {
    showAlertModal("Không tìm thấy vùng hiển thị chi tiết hóa đơn.", "error");
    return;
  }
  const formatMoney = value => `${new Intl.NumberFormat("vi-VN").format(value)} ₫`;
  const [detail, items] = await Promise.all([getOrderById(order[6]), getOrderDetails(order[6])]);
  if (!detail) {
    showAlertModal("Không tìm thấy hóa đơn.", "error");
    return;
  }
  const rowsHtml = items.map(item => `
      <tr><td><div class="import-product"><span class="import-product-icon material-symbols-outlined" aria-hidden="true">deployed_code</span><span>${escape(item.productName)}</span></div></td>
      <td><span class="import-quantity">${item.soLuong}</span></td>
      <td>${formatMoney(item.donGia)}</td>
      <td class="import-total-cell">${formatMoney(item.thanhTien)}</td>
    </tr>`).join("");

  detailPanel.innerHTML = `
    <div class="order-detail-scroll">
      <div class="detail-table-wrap">
        <table class="detail-table">
          <thead><tr><th>SẢN PHẨM</th><th>SỐ LƯỢNG</th><th>ĐƠN GIÁ</th><th>THÀNH TIỀN</th></tr></thead>
          <tbody>${rowsHtml || "<tr><td colspan=\"4\" class=\"import-empty\">Không có chi tiết</td></tr>"}</tbody>
        </table>
      </div>
      <div class="order-detail-heading">
        <div><h2>${escape(detail.id)}</h2><span class="tag ${detail.trangThai === 3 ? "green" : detail.trangThai === 0 ? "locked" : detail.trangThai === 2 ? "blue" : "warn"}">${escape(detail.statusText)}</span></div>
        <p>Khách hàng: <b>${escape(detail.customerName)}</b></p>
        <p>Nhân viên duyệt: <b>${escape(detail.employeeName || "Khách đặt online · Chưa phân công")}</b></p>
        <p>Ngày đặt: <b>${escape(detail.date || "—")}</b> · Ngày giao: <b>${escape(detail.deliveryDate || "Chưa cập nhật")}</b></p>
      </div>
      <div class="detail-promotions">
        <span>Khuyến mãi áp dụng</span>
        <div>${detail.promotionLabels.length ? detail.promotionLabels.map(label => `<span class="promotion-chip">${escape(label)}</span>`).join("") : "<span class=\"muted\">Không có</span>"}</div>
      </div>
      <div class="detail-total">
        <span>Tổng tiền hàng</span><strong>${formatMoney(detail.total)}</strong>
        <span>Tiền khuyến mãi</span><strong class="discount">${formatMoney(detail.promotionAmount)}</strong>
        <span>Thành tiền (sau CTKM)</span><strong>${formatMoney(detail.payableTotal)}</strong>
      </div>
    </div>
    ${detail.trangThai === 2 ? `<form class="order-delivery-form"><label for="order-delivery-date">Ngày giao</label><input id="order-delivery-date" name="deliveryDate" type="date" min="${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())}" value="${escape(detail.deliveryDate)}" required><button class="btn" type="submit">Lưu ngày giao &amp; hoàn thành</button><small>Ngày giao phải từ hôm nay trở đi. Lưu sẽ chuyển hóa đơn sang trạng thái Hoàn thành.</small></form>` : ""}`;
  detailPanel.classList.remove("promotion-detail-panel");
  document.querySelectorAll("#orders-body tr").forEach(card => card.classList.toggle("active", card.dataset.orderId === String(order[6])));
  detailPanel.querySelector(".order-delivery-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const input = event.currentTarget.elements.deliveryDate;
    const submitButton = event.currentTarget.querySelector("button[type=submit]");
    submitButton.disabled = true;
    try {
      await updateOrderDeliveryDate(order[6], input.value);
      document.dispatchEvent(new CustomEvent("data-added"));
      showAlertModal("Đã lưu ngày giao và hoàn thành hóa đơn.", "success");
    } catch (error) {
      showAlertModal(`Không thể cập nhật ngày giao: ${error.message}`, "error");
      submitButton.disabled = false;
    }
  });
}
