// Property Validation
export {
  PropertyTypeSchema,
  PropertyStatusSchema,
  PropertyListingStateSchema,
  CreatePropertySchema,
  UpdatePropertySchema,
  PropertySchema,
  type PropertyType,
  type PropertyStatus,
  type PropertyListingState,
  type CreateProperty,
  type UpdateProperty,
  type Property,
} from './property.validation.js';

// Tenant Validation
export {
  TenantStatusSchema,
  CreateTenantSchema,
  UpdateTenantSchema,
  TenantSchema,
  type TenantStatus,
  type CreateTenant,
  type UpdateTenant,
  type Tenant,
} from './tenant.validation.js';

// Lease Validation
export {
  LeaseStatusSchema,
  CreateLeaseSchema,
  UpdateLeaseSchema,
  LeaseSchema,
  type LeaseStatus,
  type CreateLease,
  type UpdateLease,
  type Lease,
} from './lease.validation.js';

// Transaction Validation
export {
  TransactionTypeSchema,
  IncomeCategorySchema,
  ExpenseCategorySchema,
  TransactionCategorySchema,
  CreateTransactionSchema,
  UpdateTransactionSchema,
  TransactionSchema,
  TransactionWithSplitsSchema,
  UpdateTransactionWithSplitsSchema,
  type TransactionType,
  type IncomeCategory,
  type ExpenseCategory,
  type TransactionCategory,
  type CreateTransaction,
  type UpdateTransaction,
  type Transaction,
  type TransactionWithSplits,
  type UpdateTransactionWithSplits,
} from './transaction.validation.js';

// Event Validation
export {
  EventTypeSchema,
  CreateEventSchema,
  UpdateEventSchema,
  EventSchema,
  type EventType,
  type CreateEvent,
  type UpdateEvent,
  type Event,
} from './event.validation.js';

// Document Validation
export {
  AllowedMimeTypesSchema,
  EntityTypeSchema,
  CreateDocumentSchema,
  UpdateDocumentSchema,
  DocumentSchema,
  FileUploadSchema,
  MAX_DOCUMENT_SIZE,
  ALLOWED_MIME_TYPES,
  type AllowedMimeTypes,
  type EntityType,
  type CreateDocument,
  type UpdateDocument,
  type Document,
  type FileUpload,
} from './document.validation.js';

// Auth Validation
export {
  LoginFormSchema,
  ForgotPasswordSchema,
  ResetPasswordSchema,
  type LoginFormData,
  type ForgotPassword,
  type ResetPassword,
} from './auth.validation.js';

// User Validation
export {
  CreateUserSchema,
  InviteUserSchema,
  type InviteUser,
  UpdateUserSchema,
  UpdateUserRoleSchema,
  RoleSchema,
  LoginSchema,
  ChangePasswordSchema,
  type CreateUser,
  type UpdateUser,
  type UpdateUserRole,
  type Login,
  type Role,
  type ChangePassword,
} from './user.validation.js';

// Property Ownership Validation
export {
  PropertyOwnershipCreateSchema,
  PropertyOwnershipUpdateSchema,
  PropertyOwnershipSplitsSchema,
  validateOwnershipSum,
} from './propertyOwnership.validation.js';
export type {
  PropertyOwnershipCreate,
  PropertyOwnershipUpdate,
  PropertyOwnershipSplits,
} from './propertyOwnership.validation.js';

// Transaction Split Validation
export {
  TransactionSplitSchema,
  TransactionSplitsArraySchema,
} from './transactionSplit.validation.js';
export type { TransactionSplit } from './transactionSplit.validation.js';

// Settlement Validation
export {
  SettlementCreateSchema,
  SettlementUpdateSchema,
} from './settlement.validation.js';
export type {
  SettlementCreate,
  SettlementUpdate,
} from './settlement.validation.js';

// BankAccount Validation
export {
  SyncStatusSchema,
  UpdateBankAccountSchema,
  BankAccountResponseSchema,
  type SyncStatus,
  type UpdateBankAccount,
  type BankAccountResponse,
} from './bankAccount.validation.js';

// MatchingRule Validation
export {
  TransactionTypeSchema as MatchingRuleTransactionTypeSchema,
  CreateMatchingRuleSchema,
  UpdateMatchingRuleSchema,
  MatchingRuleSchema,
  ReorderRulesSchema,
  TestRuleSchema,
  type TransactionType as MatchingRuleTransactionType,
  type CreateMatchingRule,
  type UpdateMatchingRule,
  type MatchingRule,
  type ReorderRules,
  type TestRule,
} from './matchingRule.validation.js';

// PendingTransaction Validation
export {
  bulkIdsSchema,
  bulkUpdateSchema,
  type BulkIds,
  type BulkUpdate,
} from './pendingTransaction.validation.js';

// ApiKey Validation
export {
  ApiKeyScopeSchema,
  CreateApiKeySchema,
  RevokeApiKeySchema,
  type ApiKeyScope,
  type CreateApiKey,
  type RevokeApiKey,
} from './apiKey.validation.js';

// AI estate agent
export * from './agent/index.js';

// Monzo Settings Validation
export {
  httpsOrLocalhostUrl,
  MonzoSettingsUpdateSchema,
  MonzoSettingsSchema,
  type MonzoSettingsUpdate,
  type MonzoSettingsResponse,
} from './monzoSettings.validation.js';
