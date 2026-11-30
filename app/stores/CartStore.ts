// stores/cartStore.ts - User-specific cart management

import { create } from 'zustand';

import toast from 'react-hot-toast';
import {
  DEFAULT_PRICING_SETTINGS,
  calculateTotals,
  fromCents,
  toCents,
  type PricingItem,
} from '@/lib/pricing';

export interface CartItem {
  id: string;
  name: string;
  price: number;
  image: string;
  type: string;
  stock: number;
  discount: number;
  quantity: number;
  maxStock: number;
}

interface CartStore {
  items: CartItem[];
  isOpen: boolean;
  isUpdatingStock: boolean;
  currentUserId: string | null;

  // Actions
  addItem: (product: Omit<CartItem, 'quantity'>) => Promise<{ success: boolean; message: string }>;
  removeItem: (id: string) => Promise<void>;
  updateQuantity: (id: string, quantity: number) => Promise<{ success: boolean; message?: string }>;
  clearCart: (isPurchase?: boolean) => Promise<void>;
  toggleCart: () => void;
  closeCart: () => void;
  openCart: () => void;

  // User management
  setCurrentUser: (userId: string | null) => void;
  loadUserCart: (userId: string | null) => void;
  saveUserCart: () => void;

  // Stock: the cart only mirrors server stock, it never changes it (audit SEC-03 / BL-01).
  // Stock is taken when the order is placed (POST /api/order).
  syncStockWithServer: () => Promise<void>;

  // Getters
  getTotalItems: () => number;
  getTotalPrice: () => number;
  getTotalDiscount: () => number;
  getOriginalTotal: () => number;
  getDiscountPercentage: () => number;
  getItemById: (id: string) => CartItem | undefined;
  completePurchase: () => Promise<void>;
  markItemsAsPurchased: (itemIds: string[]) => Promise<void>;
}

// Utility functions pentru user-specific storage
const getUserCartKey = (userId: string | null) => {
  return userId ? `cart-user-${userId}` : 'cart-guest';
};

const getUserCartFromStorage = (userId: string | null): CartItem[] => {
  if (typeof window === 'undefined') return [];

  try {
    const key = getUserCartKey(userId);
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) : [];
  } catch (error) {
    console.error('Error loading user cart:', error);
    return [];
  }
};

const saveUserCartToStorage = (userId: string | null, items: CartItem[]) => {
  if (typeof window === 'undefined') return;

  try {
    const key = getUserCartKey(userId);
    localStorage.setItem(key, JSON.stringify(items));
  } catch (error) {
    console.error('Error saving user cart:', error);
  }
};

/** Cart lines as pricing input (cents). */
export const cartPricingItems = (items: CartItem[]): PricingItem[] =>
  items.map((item) => ({
    unitPriceCents: toCents(item.price),
    discountPercent: Math.min(100, Math.max(0, item.discount || 0)),
    quantity: item.quantity,
  }));

// Subtotal / discount only (delivery is decided at checkout with the shop settings).
const cartTotals = (items: CartItem[]) =>
  calculateTotals(cartPricingItems(items), DEFAULT_PRICING_SETTINGS, 'courier');

export const useCartStore = create<CartStore>()((set, get) => ({
  items: [],
  isOpen: false,
  isUpdatingStock: false,
  currentUserId: null,

  // User management
  setCurrentUser: (userId: string | null) => {
    const currentUserId = get().currentUserId;

    // Salvează cart-ul utilizatorului curent înainte de a schimba
    if (currentUserId !== userId) {
      get().saveUserCart();

      // Încarcă cart-ul noului utilizator
      const newUserItems = getUserCartFromStorage(userId);

      set({
        currentUserId: userId,
        items: newUserItems,
      });

      // Sync stock pentru noul utilizator
      setTimeout(() => {
        get().syncStockWithServer();
      }, 500);
    }
  },

  loadUserCart: (userId: string | null) => {
    const items = getUserCartFromStorage(userId);
    set({
      items,
      currentUserId: userId,
    });
  },

  saveUserCart: () => {
    const { items, currentUserId } = get();
    saveUserCartToStorage(currentUserId, items);
  },

  // The cart is local intent only: adding, removing and changing quantities never touches
  // server stock. `stock`/`maxStock` mirror the available server stock.
  addItem: async (product) => {
    try {
      set({ isUpdatingStock: true });

      const items = get().items;
      const existingItem = items.find((item) => item.id === product.id);
      const available = product.stock;

      if (existingItem) {
        const newQuantity = existingItem.quantity + 1;
        if (newQuantity > available) {
          return { success: false, message: 'Not enough stock available!' };
        }
        set({
          items: items.map((item) =>
            item.id === product.id
              ? { ...item, quantity: newQuantity, stock: available, maxStock: available }
              : item,
          ),
        });
        get().saveUserCart();
        toast.success(`${product.name} quantity updated!`);
        return { success: true, message: 'Product quantity updated!' };
      }

      if (available <= 0) {
        return { success: false, message: 'Product out of stock!' };
      }
      set({
        items: [...items, { ...product, quantity: 1, stock: available, maxStock: available }],
      });
      get().saveUserCart();
      toast.success(`${product.name} added to cart!`);
      return { success: true, message: 'Product added to cart!' };
    } finally {
      set({ isUpdatingStock: false });
    }
  },

  removeItem: async (id) => {
    const item = get().getItemById(id);
    if (!item) return;

    set({ items: get().items.filter((cartItem) => cartItem.id !== id) });
    get().saveUserCart();
    toast(`${item.name} removed from cart`);
  },

  updateQuantity: async (id, quantity) => {
    if (quantity <= 0) {
      await get().removeItem(id);
      return { success: true };
    }

    const item = get().getItemById(id);
    if (!item) {
      return { success: false, message: 'Item not found in cart' };
    }
    if (quantity > item.maxStock) {
      return { success: false, message: 'Not enough stock available!' };
    }

    set({
      items: get().items.map((cartItem) =>
        cartItem.id === id ? { ...cartItem, quantity } : cartItem,
      ),
    });
    get().saveUserCart();
    return { success: true };
  },

  clearCart: async (isPurchase: boolean = false) => {
    if (isPurchase) {
      toast.success('Order completed!');
    } else {
      toast('Cart cleared');
    }
    set({ items: [] });
    get().saveUserCart();
  },

  toggleCart: () => {
    set({ isOpen: !get().isOpen });
  },

  closeCart: () => {
    set({ isOpen: false });
  },

  openCart: () => {
    set({ isOpen: true });
  },

  syncStockWithServer: async () => {
    try {
      const items = get().items;
      if (items.length === 0) return;

      const productIds = items.map((item) => item.id);

      const response = await fetch('/api/product/stock-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ productIds }),
      });

      if (response.ok) {
        const { products } = await response.json();

        const newItems = get().items.map((item) => {
          const serverProduct = (products as { _id: string; stock: number }[]).find(
            (p) => p._id === item.id,
          );
          if (serverProduct) {
            return {
              ...item,
              stock: serverProduct.stock,
              maxStock: serverProduct.stock,
            };
          }
          return item;
        });

        set({ items: newItems });
        get().saveUserCart();
      }
    } catch (error) {
      console.error('Error syncing stock with server:', error);
    }
  },

  // Getters (rămân la fel)
  getTotalItems: () => {
    return get().items.reduce((total, item) => total + item.quantity, 0);
  },

  // Totals come from lib/pricing.ts (integer cents, same rounding as the server and Stripe)
  // and are returned in euros for display.
  getTotalPrice: () => fromCents(cartTotals(get().items).subtotalCents),

  getTotalDiscount: () => fromCents(cartTotals(get().items).discountCents),

  getOriginalTotal: () => fromCents(cartTotals(get().items).originalSubtotalCents),

  getDiscountPercentage: () => {
    const { originalSubtotalCents, discountCents } = cartTotals(get().items);
    return originalSubtotalCents > 0 ? (discountCents / originalSubtotalCents) * 100 : 0;
  },

  getItemById: (id) => {
    return get().items.find((item) => item.id === id);
  },

  completePurchase: async () => {
    set({ items: [] });
    get().saveUserCart();
    toast.success('Order completed! Thank you for your purchase!');
  },

  markItemsAsPurchased: async (itemIds: string[]) => {
    const newItems = get().items.filter((item) => !itemIds.includes(item.id));
    set({ items: newItems });
    get().saveUserCart();
  },
}));
