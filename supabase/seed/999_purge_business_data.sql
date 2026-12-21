-- =====================================================================
-- Smart Armiky ERP v2 — suppression de TOUTES les données métier
-- Garde : comptes utilisateurs (profiles), rôles, permissions.
-- IRRÉVERSIBLE. À utiliser pour passer des données de démo aux données réelles.
-- =====================================================================
begin;
truncate table
  public.payments, public.invoice_items, public.invoices, public.expenses, public.budgets, public.bank_accounts,
  public.delivery_items, public.deliveries, public.customer_interactions, public.sales_order_items, public.sales_orders,
  public.corrective_actions, public.non_conformities, public.quality_inspections, public.quality_documents,
  public.maintenance_parts, public.maintenance_interventions, public.maintenance_orders, public.maintenance_plans,
  public.production_order_materials, public.production_operations, public.production_orders,
  public.routing_operations, public.bom_items, public.bills_of_materials,
  public.purchase_order_items, public.purchase_requests, public.purchase_orders, public.supplier_evaluations,
  public.inventory_count_items, public.inventory_counts, public.stock_movements, public.stock_levels,
  public.training_participants, public.trainings, public.payrolls, public.leave_requests, public.employment_contracts,
  public.work_centers, public.machines, public.warehouses, public.products, public.suppliers, public.customers,
  public.employees, public.cost_centers, public.departments,
  public.notifications, public.audit_logs, public.document_sequences
restart identity cascade;
commit;
