import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { AbstractControl, FormArray, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { CreatePurchaseOrderRequest, PurchaseOrder } from '../purchase-orders/purchase-order.model';
import { PurchaseOrderService } from '../purchase-orders/purchase-order.service';
import { Product } from '../../products/product.model';
import { ProductService } from '../../products/product.service';
import { Unit } from '../../units/unit.model';
import { UnitService } from '../../units/unit.service';
import { Vendor } from '../../vendors/vendor.model';
import { VendorService } from '../../vendors/vendor.service';

@Component({
  selector: 'app-create-purchase-order',
  imports: [ReactiveFormsModule, DecimalPipe],
  templateUrl: './create-purchase-order.html',
  styleUrl: './create-purchase-order.scss',
})
export class CreatePurchaseOrder implements OnInit {
  private readonly formBuilder = inject(FormBuilder);
  private readonly purchaseOrdersApi = inject(PurchaseOrderService);
  private readonly vendorsApi = inject(VendorService);
  private readonly productsApi = inject(ProductService);
  private readonly unitsApi = inject(UnitService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly vendors = signal<Vendor[]>([]);
  protected readonly products = signal<Product[]>([]);
  protected readonly units = signal<Unit[]>([]);
  protected readonly loadingVendors = signal(true);
  protected readonly loadingProducts = signal(true);
  protected readonly loadingUnits = signal(true);
  protected readonly saving = signal(false);
  protected readonly loadingOrder = signal(false);
  protected readonly editingId = signal<number | null>(null);
  protected readonly error = signal<string | null>(null);

  protected readonly form = this.formBuilder.group({
    purchaseDate: [this.today(), Validators.required],
    invoiceNumber: ['', Validators.required],
    vendorId: [null as number | null, Validators.required],
    orderDiscount: [0, [Validators.required, Validators.min(0)]],
    items: this.formBuilder.array([this.createItem()]),
  });

  ngOnInit(): void {
    const id = Number(this.route.snapshot.paramMap.get('id'));
    if (Number.isInteger(id) && id > 0) {
      this.editingId.set(id);
      this.loadingOrder.set(true);
      this.purchaseOrdersApi.getPurchaseOrder(id).subscribe({
        next: (order) => {
          this.fillForm(order);
          this.loadingOrder.set(false);
        },
        error: (error: HttpErrorResponse) => {
          this.error.set(this.errorMessage(error, 'Could not load the purchase order.'));
          this.loadingOrder.set(false);
        },
      });
    }

    this.vendorsApi.getVendors().subscribe({
      next: (vendors) => {
        this.vendors.set(vendors);
        this.loadingVendors.set(false);
      },
      error: () => {
        this.error.set('Could not load vendors.');
        this.loadingVendors.set(false);
      },
    });
    this.productsApi.getProducts().subscribe({
      next: (products) => {
        this.products.set(products);
        this.loadingProducts.set(false);
      },
      error: () => {
        this.error.set('Could not load products.');
        this.loadingProducts.set(false);
      },
    });
    this.unitsApi.getUnits().subscribe({
      next: (units) => {
        this.units.set(units);
        this.loadingUnits.set(false);
      },
      error: () => {
        this.error.set('Could not load units.');
        this.loadingUnits.set(false);
      },
    });
  }

  protected get items(): FormArray {
    return this.form.controls.items;
  }

  protected addItem(): void {
    if (!this.canAddItem()) {
      return;
    }
    this.items.push(this.createItem());
  }

  protected canAddItem(): boolean {
    const lastItem = this.items.at(this.items.length - 1);
    return lastItem?.valid ?? false;
  }

  protected removeItem(index: number): void {
    if (this.items.length > 1) {
      this.items.removeAt(index);
    }
  }

  protected rateExcludingGst(index: number): string {
    const rate = this.lineFigures(index).exclusiveRate;
    return rate === null ? '' : rate.toFixed(2);
  }

  protected lineAmount(index: number): number {
    return this.lineFigures(index).amount;
  }

  protected subtotal(): number {
    return this.roundMoney(
      this.items.controls.reduce((sum, _, index) => sum + this.lineFigures(index).taxable, 0),
    );
  }

  protected cgstTotal(): number {
    return this.roundMoney(
      this.items.controls.reduce((sum, _, index) => sum + this.lineFigures(index).cgst, 0),
    );
  }

  protected sgstTotal(): number {
    return this.roundMoney(
      this.items.controls.reduce((sum, _, index) => sum + this.lineFigures(index).sgst, 0),
    );
  }

  protected roundOff(): number {
    return this.roundMoney(this.roundedTotal() - this.grossBeforeRound());
  }

  protected roundedTotal(): number {
    return Math.round(this.grossBeforeRound());
  }

  protected amountPayable(): number {
    return this.roundMoney(this.roundedTotal() - this.orderDiscount());
  }

  protected itemProductId(item: AbstractControl): number | null {
    const value = item.get('productId')?.value;
    return value === null || value === undefined || value === '' ? null : Number(value);
  }

  protected itemUnit(item: AbstractControl): string | null {
    const value = item.get('unit')?.value;
    return typeof value === 'string' && value.trim() ? value : null;
  }

  protected knownProduct(productId: number | null): boolean {
    return this.products().some((product) => product.productId === productId);
  }

  protected knownUnit(unitName: string | null): boolean {
    return this.units().some((unit) => unit.unitName === unitName);
  }

  protected submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.saving.set(true);
    this.error.set(null);
    const editingId = this.editingId();
    const request =
      editingId === null
        ? this.purchaseOrdersApi.createPurchaseOrder(this.requestBody())
        : this.purchaseOrdersApi.updatePurchaseOrder(editingId, this.requestBody());
    request.subscribe({
      next: () => {
        void this.router.navigate(['/purchase/orders']);
      },
      error: (error: HttpErrorResponse) => {
        this.error.set(
          this.errorMessage(
            error,
            editingId === null
              ? 'Could not create the purchase order.'
              : 'Could not update the purchase order.',
          ),
        );
        this.saving.set(false);
      },
    });
  }

  private fillForm(order: PurchaseOrder): void {
    this.form.patchValue({
      purchaseDate: order.purchaseDate,
      invoiceNumber: order.invoiceNumber,
      vendorId: order.vendorId,
      orderDiscount: order.cashDiscount ?? 0,
    });
    this.items.clear();
    for (const item of order.items) {
      const group = this.createItem();
      group.setValue({
        productId: item.productId,
        qty: item.qty,
        unit: item.unit,
        rate: item.rate,
        discount: item.discount ?? 0,
      });
      this.items.push(group);
    }
    if (this.items.length === 0) {
      this.items.push(this.createItem());
    }
  }

  private createItem() {
    return this.formBuilder.group({
      productId: [null as number | null, [Validators.required, Validators.min(1)]],
      qty: [null as number | null, [Validators.required, Validators.min(0.001)]],
      unit: [null as string | null, Validators.required],
      rate: [null as number | null, [Validators.required, Validators.min(0)]],
      discount: [0, [Validators.required, Validators.min(0)]],
    });
  }

  private lineFigures(index: number): {
    exclusiveRate: number | null;
    amount: number;
    taxable: number;
    cgst: number;
    sgst: number;
  } {
    const item = this.items.at(index).getRawValue();
    const inclusive = Number(item.rate ?? 0);
    const discount = Number(item.discount ?? 0);
    const qty = Number(item.qty ?? 0);
    const gstPercent = this.gstPercentFor(item.productId);
    const hasRate = item.rate !== null && item.rate !== undefined && Number.isFinite(inclusive);
    const exclusiveRate = hasRate ? this.roundMoney(inclusive / (1 + gstPercent / 100)) : null;
    const exclusive = exclusiveRate ?? 0;
    const taxable = this.roundMoney((exclusive - discount) * qty);
    const gst = this.roundMoney((taxable * gstPercent) / 100);
    const cgst = this.roundMoney(gst / 2);
    return {
      exclusiveRate,
      amount: this.roundMoney((inclusive - discount) * qty),
      taxable,
      cgst,
      sgst: this.roundMoney(gst - cgst),
    };
  }

  private gstPercentFor(productId: number | null): number {
    if (productId === null) {
      return 0;
    }
    const product = this.products().find((entry) => entry.productId === Number(productId));
    return Number(product?.gstPercent ?? 0);
  }

  private grossBeforeRound(): number {
    return this.roundMoney(this.subtotal() + this.cgstTotal() + this.sgstTotal());
  }

  private orderDiscount(): number {
    return Number(this.form.get('orderDiscount')?.value ?? 0);
  }

  private roundMoney(value: number): number {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private requestBody(): CreatePurchaseOrderRequest {
    const value = this.form.getRawValue();
    const vendor = this.vendors().find((entry) => entry.vendorId === Number(value.vendorId));
    return {
      purchaseDate: value.purchaseDate ?? '',
      invoiceNumber: value.invoiceNumber?.trim() ?? '',
      vendorId: Number(value.vendorId),
      vendorName: vendor?.name ?? '',
      cashDiscount: this.orderDiscount(),
      purchaseTotalAmount: this.amountPayable(),
      cgst: this.cgstTotal(),
      sgst: this.sgstTotal(),
      items: value.items.map((item, index) => {
        const gstPercent = this.gstPercentFor(item.productId);
        return {
          productId: Number(item.productId),
          qty: Number(item.qty),
          unit: item.unit?.trim() ?? '',
          rate: Number(item.rate),
          rateExcludingGst: this.lineFigures(index).exclusiveRate ?? 0,
          discount: Number(item.discount ?? 0),
          gstPercent,
          totalAmount: this.lineFigures(index).amount,
        };
      }),
    };
  }

  private today(): string {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  }

  private errorMessage(error: HttpErrorResponse, fallback: string): string {
    if (typeof error.error === 'string' && error.error.trim()) {
      return error.error;
    }
    if (error.error && typeof error.error === 'object' && 'message' in error.error) {
      const message = error.error.message;
      if (typeof message === 'string' && message.trim()) {
        return message;
      }
    }
    return fallback;
  }
}
