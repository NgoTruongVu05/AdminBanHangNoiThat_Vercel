import { fetchTables, insertRecord, updateRecord } from "./apiClient.js";
import { cached, field, invalidate } from "./modelUtils.js";
import { createAccount, ensureAccountAvailable, updateAccountStatus } from "./accountsModel.js";

export async function createCustomer(record) {
  const result = await insertRecord("KHACHHANG", record);
  invalidate("customers");
  return result;
}
export async function createCustomerWithAccount(customer, account) {
  await ensureAccountAvailable(account);
  const createdCustomer = await createCustomer(customer);
  const customerRecord = Array.isArray(createdCustomer) ? createdCustomer[0] : createdCustomer;
  const customerId = field(customerRecord || {}, "id_khachHang");
  await createAccount({ ...account, ID_khachHang: customerId });
  return createdCustomer;
}

export async function updateCustomer(id, record) {
  const result = await updateRecord("KHACHHANG", { id_khachHang: id }, record);
  invalidate("customers");
  return result;
}

export async function updateCustomerStatus(id, trangThai) {
  try {
    await updateAccountStatus({ id_khachHang: id }, trangThai);
  } catch (error) {
    console.warn("Không thể đồng bộ trạng thái DANGNHAP cho khách hàng:", error.message);
  }
  invalidate("customers");
  invalidate("accounts");
}

export async function getCustomers() {
  return cached("customers", async () => {
    const raw = await fetchTables(["KHACHHANG", "DANGNHAP", "HOADON", "DIACHIGIAOHANG"]);
    const accounts = raw.DANGNHAP || [];
    const orders = raw.HOADON || [];
    const addresses = raw.DIACHIGIAOHANG || [];
    return (raw.KHACHHANG || []).map(item => {
      const account = accounts.find(entry =>
        String(field(entry, "id_khachHang")) === String(field(item, "id_khachHang"))
      );
      const customerOrders = orders.filter(entry =>
        String(field(entry, "id_khachHang")) === String(field(item, "id_khachHang")) &&
        Number(field(entry, "trangThai") ?? 0) === 3
      );
      const defaultAddress = addresses.find(entry =>
        String(field(entry, "id_khachHang")) === String(field(item, "id_khachHang")) &&
        Number(field(entry, "macDinh") ?? 0) === 1
      ) || addresses.find(entry =>
        String(field(entry, "id_khachHang")) === String(field(item, "id_khachHang"))
      );
      const trangThai = Number(field(account || {}, "trangThai") ?? 1);
      return {
        rawId: field(item, "id_khachHang"),
        id: String(field(item, "id_khachHang")),
        name: field(item, "hoTen") || "",
        phone: field(item, "SDT") || field(item, "sdt") || "",
        email: field(item, "email") || "",
        orders: customerOrders.length,
        spending: customerOrders.reduce((sum, entry) => sum + Number(field(entry, "tongTien") || 0), 0),
        status: trangThai === 0 ? "Bị khóa" : "Đang hoạt động",
        trangThai,
        tinhThanh: field(defaultAddress || {}, "tinhThanh") ?? "",
        phuongXa: field(defaultAddress || {}, "phuongXa") ?? "",
        duong: field(defaultAddress || {}, "duong") || ""
      };
    });
  });
}

export async function getOrderCustomerOptions() {
  const [customers, raw] = await Promise.all([
    getCustomers(),
    fetchTables(["DIACHIGIAOHANG"])
  ]);
  const addresses = raw.DIACHIGIAOHANG || [];
  return customers
    .filter(customer => customer.trangThai !== 0)
    .map(customer => {
      const customerAddresses = addresses.filter(address =>
        String(field(address, "id_khachHang")) === String(customer.rawId)
      );
      const address = customerAddresses.find(item => Number(field(item, "macDinh")) === 1) || customerAddresses[0];
      return {
        value: customer.rawId,
        label: `${customer.name}${customer.phone ? ` (${customer.phone})` : ""}`,
        addressId: field(address || {}, "id_diaChi") || null
      };
    });
}
