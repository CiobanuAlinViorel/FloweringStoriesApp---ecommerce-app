// hooks/useStockSync.ts - Hook for automatic stock synchronization
import { useEffect, useRef, useCallback, useState } from 'react';
import toast from 'react-hot-toast';
import { useCartStore } from '@/app/stores/CartStore';

interface UseStockSyncOptions {
  /** Interval in milliseconds for periodic sync (default: 30000ms = 30s) */
  syncInterval?: number;
  /** Whether to sync immediately on mount (default: true) */
  syncOnMount?: boolean;
  /** Whether to sync when the window gains focus (default: true) */
  syncOnFocus?: boolean;
  /** Whether to sync when the window becomes visible (default: true) */
  syncOnVisible?: boolean;
}

export const useStockSync = (options: UseStockSyncOptions = {}) => {
  const {
    syncInterval = 30000, // 30 seconds
    syncOnMount = true,
    syncOnFocus = true,
    syncOnVisible = true,
  } = options;

  const { syncStockWithServer, items } = useCartStore();
  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const lastSyncRef = useRef<number>(0); // for throttling
  const [lastSync, setLastSync] = useState(0); // for display

  // Throttled sync function to prevent too frequent calls
  const throttledSync = useCallback(async () => {
    const now = Date.now();
    // Don't sync more than once every 5 seconds
    if (now - lastSyncRef.current < 5000) return;

    lastSyncRef.current = now;

    if (items.length > 0) {
      try {
        await syncStockWithServer();
        setLastSync(now);
      } catch (error) {
        console.error('❌ Failed to sync stock:', error);
      }
    }
  }, [syncStockWithServer, items.length]);

  // Set up periodic sync
  useEffect(() => {
    if (items.length === 0) {
      // Clear interval if no items in cart
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      return;
    }

    // Set up interval for periodic sync
    intervalRef.current = setInterval(throttledSync, syncInterval);

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [throttledSync, syncInterval, items.length]);

  // Sync on mount (from a timer callback, like the periodic sync, not in the effect body)
  useEffect(() => {
    if (!syncOnMount || items.length === 0) return;
    const timer = setTimeout(throttledSync, 0);
    return () => clearTimeout(timer);
  }, [syncOnMount, throttledSync, items.length]);

  // Sync when window gains focus
  useEffect(() => {
    if (!syncOnFocus) return;

    const handleFocus = () => {
      throttledSync();
    };

    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [syncOnFocus, throttledSync]);

  // Sync when page becomes visible (Page Visibility API)
  useEffect(() => {
    if (!syncOnVisible) return;

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        throttledSync();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [syncOnVisible, throttledSync]);

  // Manual sync function that can be called by components
  const manualSync = useCallback(async () => {
    await throttledSync();
  }, [throttledSync]);

  return {
    manualSync,
    isActive: items.length > 0,
    lastSync,
  };
};

// Hook for monitoring cart item stock status
export const useCartStockMonitor = () => {
  const { items, updateQuantity, removeItem } = useCartStore();
  const [stockIssues, setStockIssues] = useState<
    Array<{
      productId: string;
      productName: string;
      requestedQuantity: number;
      availableStock: number;
      issue: 'out_of_stock' | 'insufficient_stock';
    }>
  >([]);

  // Check all cart items for stock issues
  const checkCartStock = useCallback(async () => {
    // Nothing to check; issues for an empty cart are hidden below.
    if (items.length === 0) return;

    const productIds = items.map((item) => item.id);

    try {
      const response = await fetch('/api/product/stock-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ productIds }),
      });

      if (response.ok) {
        const { products } = await response.json();
        const issues: typeof stockIssues = [];

        items.forEach((cartItem) => {
          const serverProduct = (products as { _id: string; stock: number }[]).find(
            (p) => p._id === cartItem.id,
          );
          if (serverProduct) {
            if (serverProduct.stock === 0) {
              issues.push({
                productId: cartItem.id,
                productName: cartItem.name,
                requestedQuantity: cartItem.quantity,
                availableStock: 0,
                issue: 'out_of_stock',
              });
            } else if (serverProduct.stock < cartItem.quantity) {
              issues.push({
                productId: cartItem.id,
                productName: cartItem.name,
                requestedQuantity: cartItem.quantity,
                availableStock: serverProduct.stock,
                issue: 'insufficient_stock',
              });
            }
          }
        });

        setStockIssues(issues);
      }
    } catch (error) {
      console.error('Error checking cart stock:', error);
    }
  }, [items]);

  // Auto-resolve stock issues
  const autoResolveStockIssues = useCallback(async () => {
    for (const issue of stockIssues) {
      if (issue.issue === 'out_of_stock') {
        // Remove item if completely out of stock
        await removeItem(issue.productId);
        toast.error(`${issue.productName} was removed from your cart (out of stock)`);
      } else if (issue.issue === 'insufficient_stock') {
        // Update quantity to available stock
        await updateQuantity(issue.productId, issue.availableStock);
        toast(`${issue.productName} quantity updated to ${issue.availableStock} (limited stock)`);
      }
    }
    setStockIssues([]);
  }, [stockIssues, removeItem, updateQuantity]);

  // Manual resolve function for user control
  const resolveStockIssue = useCallback(
    async (productId: string, action: 'remove' | 'update' | 'keep') => {
      const issue = stockIssues.find((i) => i.productId === productId);
      if (!issue) return;

      switch (action) {
        case 'remove':
          await removeItem(productId);
          break;
        case 'update':
          await updateQuantity(productId, issue.availableStock);
          break;
        case 'keep':
          // Do nothing, keep current quantity (user's choice)
          break;
      }

      setStockIssues((prev) => prev.filter((i) => i.productId !== productId));
    },
    [stockIssues, removeItem, updateQuantity],
  );

  // Check stock now and then every 45 seconds (both from timer callbacks)
  useEffect(() => {
    const first = setTimeout(checkCartStock, 0);
    const interval = setInterval(checkCartStock, 45000);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [checkCartStock]);

  const currentIssues = items.length === 0 ? [] : stockIssues;

  return {
    stockIssues: currentIssues,
    hasStockIssues: currentIssues.length > 0,
    checkCartStock,
    autoResolveStockIssues,
    resolveStockIssue,
  };
};
