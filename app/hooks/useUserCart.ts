import React from 'react';
import { useCartStore } from '../stores/CartStore';
import { useSession } from 'next-auth/react';

// Hook pentru inițializarea cart-ului user-specific
export const useUserCart = () => {
  const { data: session, status } = useSession();
  const setCurrentUser = useCartStore((state) => state.setCurrentUser);
  //const loadUserCart = useCartStore(state => state.loadUserCart);

  React.useEffect(() => {
    if (status !== 'loading') {
      const userId = session?.user?.id || null;
      setCurrentUser(userId);
    }
  }, [session, status, setCurrentUser]);
};
