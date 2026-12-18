import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { InventoryService } from './inventory.service';
import { StockItem } from './stock.model';

@Component({
  selector: 'app-inventory',
  imports: [DecimalPipe, ReactiveFormsModule],
  templateUrl: './inventory.html',
  styleUrl: './inventory.scss',
})
export class Inventory implements OnInit {
  private readonly inventoryApi = inject(InventoryService);

  protected readonly items = signal<StockItem[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly filter = new FormControl('', { nonNullable: true });
  protected readonly query = signal('');
  protected readonly visibleItems = computed(() => {
    const name = this.query().trim().toLowerCase();
    if (!name) {
      return this.items();
    }
    return this.items().filter((item) => item.productName.toLowerCase().includes(name));
  });

  constructor() {
    this.filter.valueChanges.pipe(takeUntilDestroyed()).subscribe((value) => {
      this.query.set(value);
    });
  }

  ngOnInit(): void {
    this.inventoryApi.getStock().subscribe({
      next: (items) => {
        this.items.set(items);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Could not load inventory.');
        this.loading.set(false);
      },
    });
  }
}
