import type { PermissionKey, UserRole } from './constants.js';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  permissions: PermissionKey[];
  mustChangePassword?: boolean;
  lastLoginAt?: string | null;
}

export interface Category {
  id: number;
  name: string;
  description: string | null;
  color: string;
  active: boolean;
  productCount?: number;
}

export interface Supplier {
  id: number;
  name: string;
  document: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  commercialContact: string | null;
  notes: string | null;
  active: boolean;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: number;
  name: string;
  internalCode: string;
  barcode: string | null;
  description: string | null;
  categoryId: number;
  categoryName?: string;
  categoryColor?: string;
  brand: string | null;
  supplierId: number | null;
  supplierName?: string | null;
  imageUrl: string | null;
  unit: string;
  costCents: number;
  salePriceCents: number;
  profitMarginPct: number;
  stockQty: number;
  minStock: number;
  maxStock: number;
  isPerishable: boolean;
  active: boolean;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductBatch {
  id: number;
  productId: number;
  productName?: string;
  productInternalCode?: string;
  productUnit?: string;
  supplierId: number | null;
  supplierName?: string | null;
  batchCode: string;
  manufactureDate: string | null;
  expiryDate: string;
  initialQty: number;
  currentQty: number;
  status: 'ATIVO' | 'ESGOTADO' | 'DESCARTADO';
  notes: string | null;
  isDemo: boolean;
  daysUntilExpiry?: number;
  alertLevel?: 'VENCIDO' | 'CRITICO' | 'URGENTE' | 'ATENCAO' | 'PREVENTIVO' | 'OK';
  createdAt: string;
  updatedAt: string;
}

export interface StockMovement {
  id: number;
  productId: number;
  productName?: string;
  productUnit?: string;
  batchId: number | null;
  batchCode?: string | null;
  type:
    | 'ENTRADA'
    | 'SAIDA'
    | 'AJUSTE'
    | 'VENDA'
    | 'CANCELAMENTO_VENDA'
    | 'PERDA'
    | 'COMPRA'
    | 'INVENTARIO';
  qtyDelta: number;
  qtyBefore: number;
  qtyAfter: number;
  unitCostCents: number | null;
  reason: string;
  referenceType: string | null;
  referenceId: number | null;
  userId: number;
  userName?: string;
  isDemo: boolean;
  createdAt: string;
}

export interface Customer {
  id: number;
  name: string;
  cpf: string | null;
  phone: string | null;
  email: string | null;
  birthDate: string | null;
  address: string | null;
  notes: string | null;
  loyaltyPoints: number;
  lgpdConsent: boolean;
  lgpdConsentAt: string | null;
  anonymized: boolean;
  active: boolean;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
  // Computed CRM stats
  totalSpentCents?: number;
  purchaseCount?: number;
  avgTicketCents?: number;
  lastPurchaseAt?: string | null;
  segment?: 'VIP' | 'RECORRENTE' | 'NOVO' | 'INATIVO' | 'SEM_COMPRAS';
  favoriteProducts?: Array<{ productId: number; productName: string; totalQty: number; totalCents?: number }>;
}

export interface PaymentMethodConfig {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
  feePct: number;
  settlementDays: number;
}

export interface LoyaltyConfig {
  pointsPerReal: number;
  pointValueCents: number;
  minRedeemPoints: number;
  minPurchaseCents: number;
  expirationDays: number;
  birthdayBonusPoints: number;
}

export interface AlertsConfig {
  validityDays: number[];
  lowMarginPct: number;
  inactiveCustomerDays: number;
}

export interface BrandingConfig {
  appName: string;
  tagline: string;
  loginDescription: string;
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  backgroundColor: string;
  surfaceColor: string;
  mutedColor: string;
  textColor: string;
}

export interface StoreProfile {
  name: string;
  tradeName: string;
  cnpj: string;
  phone: string;
  email: string;
  address: string;
  cityState: string;
}

export interface SystemSettingsPayload {
  branding: BrandingConfig;
  storeProfile: StoreProfile;
  alertsConfig: AlertsConfig;
  paymentMethods: PaymentMethodConfig[];
  loyaltyConfig: LoyaltyConfig;
  demoStats: {
    hasDemoData: boolean;
    demoProducts: number;
    demoSales: number;
    demoCustomers: number;
  };
}

export interface SaleItem {
  id: number;
  saleId: number;
  productId: number;
  productName: string;
  unit: string;
  qty: number;
  unitPriceCents: number;
  unitCostCents: number;
  discountCents: number;
  totalCents: number;
}

export interface SalePayment {
  id: number;
  saleId: number;
  methodId: string;
  methodName: string;
  amountCents: number;
  receivedCents: number;
  changeCents: number;
}

export interface Sale {
  id: number;
  saleNumber: string;
  customerId: number | null;
  customerName?: string | null;
  userId: number;
  userName?: string;
  cashRegisterId: number | null;
  subtotalCents: number;
  itemDiscountCents: number;
  saleDiscountCents: number;
  couponId: number | null;
  couponCode?: string | null;
  couponDiscountCents: number;
  loyaltyPointsRedeemed: number;
  loyaltyDiscountCents: number;
  loyaltyPointsEarned: number;
  totalCents: number;
  totalCostCents: number;
  paymentMethod: string;
  status: 'CONCLUIDA' | 'CANCELADA';
  cancelledAt: string | null;
  cancelledByName?: string | null;
  cancelReason: string | null;
  notes: string | null;
  isDemo: boolean;
  createdAt: string;
  items?: SaleItem[];
  payments?: SalePayment[];
}

export interface CashRegisterSession {
  id: number;
  openedBy: number;
  openedByName?: string;
  closedBy: number | null;
  closedByName?: string | null;
  openingBalanceCents: number;
  expectedCashCents: number;
  countedCashCents: number | null;
  differenceCents: number | null;
  status: 'ABERTO' | 'FECHADO';
  notes: string | null;
  openedAt: string;
  closedAt: string | null;
  summary?: {
    salesCount: number;
    totalSalesCents: number;
    byMethod: Array<{ methodName: string; totalCents: number }>;
  };
}

export interface FinancialCategory {
  id: number;
  name: string;
  type: 'RECEITA' | 'DESPESA';
  color: string;
  active: boolean;
}

export interface FinancialEntry {
  id: number;
  entryType: 'PAGAR' | 'RECEBER';
  title: string;
  description: string | null;
  categoryId: number;
  categoryName?: string;
  supplierId: number | null;
  supplierName?: string | null;
  customerId: number | null;
  customerName?: string | null;
  saleId: number | null;
  purchaseOrderId: number | null;
  amountCents: number;
  dueDate: string;
  paidAt: string | null;
  paymentMethod: string | null;
  status: 'PENDENTE' | 'PAGO' | 'RECEBIDO' | 'CANCELADO';
  isOverdue?: boolean;
  userId: number;
  userName?: string;
  isDemo: boolean;
  createdAt: string;
}

export interface PurchaseOrderItem {
  id: number;
  purchaseOrderId: number;
  productId: number;
  productName?: string;
  productUnit?: string;
  qtyOrdered: number;
  qtyReceived: number;
  unitCostCents: number;
  totalCents: number;
  batchCode: string | null;
  manufactureDate: string | null;
  expiryDate: string | null;
}

export interface PurchaseOrder {
  id: number;
  orderNumber: string;
  supplierId: number;
  supplierName?: string;
  status: 'RASCUNHO' | 'PENDENTE' | 'RECEBIDO' | 'CANCELADO';
  orderDate: string;
  expectedDate: string | null;
  paymentTermsDays: number;
  paymentTermsLabel: string;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  notes: string | null;
  createdByName?: string;
  receivedByName?: string | null;
  receivedAt: string | null;
  isDemo: boolean;
  createdAt: string;
  items?: PurchaseOrderItem[];
}

export interface Coupon {
  id: number;
  code: string;
  description: string;
  discountType: 'PERCENTUAL' | 'FIXO';
  discountValue: number;
  minPurchaseCents: number;
  validFrom: string;
  validUntil: string;
  maxUses: number | null;
  usedCount: number;
  targetSegment: 'TODOS' | 'RECORRENTES' | 'ANIVERSARIANTES' | 'NOVOS';
  active: boolean;
  isDemo: boolean;
  createdAt: string;
}

export interface Promotion {
  id: number;
  name: string;
  description: string;
  discountType: 'PERCENTUAL' | 'FIXO';
  discountValue: number;
  categoryId: number | null;
  categoryName?: string | null;
  productId: number | null;
  productName?: string | null;
  startDate: string;
  endDate: string;
  active: boolean;
  isDemo: boolean;
  createdAt: string;
}
