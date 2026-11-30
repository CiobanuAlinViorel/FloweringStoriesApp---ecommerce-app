'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import { ChevronsUpDown, Upload, X } from 'lucide-react';
import toast from 'react-hot-toast';
import Image from 'next/image';
import { useProductStore } from '@/app/stores/ProductStore';
import type { AnyProductDetails, ProductEntry } from '@/app/types';
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react';
import { discardUpload, uploadFile } from '@/lib/cloudinary/upload';

// Define types for better type safety
type ProductType = 'book' | 'flower' | 'stationary' | '';
type FormMode = 'create' | 'edit';

interface ProductFormData {
  name: string;
  price: string;
  stock: string;
  discount?: string;
  type: ProductType;
  description: string;
  image: string;
}

interface BookFields {
  author: string;
  pages: string;
  isbn: string;
  publisher: string;
  genre: string;
  language: string;
  publicationDate: string;
}

interface FlowerFields {
  color: string;
  freshness: string;
  lifespan: string;
  season: string;
  careInstructions: string;
  expiryDate: string;
}

interface StationaryFields {
  brand: string;
  type: string;
  material: string;
  color: string;
  dimensions: {
    height: string;
    width: string;
    depth: string;
  };
}

interface Props {
  mode: FormMode;
  initialData?: ProductEntry;
  onClose: () => void;
}

const formatDateForInput = (dateString: string | Date | undefined) => {
  if (!dateString) return '';
  try {
    const date = new Date(dateString);
    return date.toISOString().split('T')[0];
  } catch {
    return '';
  }
};

const basicFormFrom = (product: ProductEntry): ProductFormData => ({
  name: product.name || '',
  price: product.price?.toString() || '',
  stock: product.stock?.toString() || '',
  type: (product.type as ProductType) || '',
  description: product.Description || '',
  image: product.image || '',
  discount: product.discount?.toString() || '',
});

/** Edit mode: the product's type-specific details, from the row itself or the store. */
async function loadProductDetails(
  product: ProductEntry,
  fetchProducts: () => Promise<void>,
): Promise<{ productType: ProductType; details: AnyProductDetails } | null> {
  const store = useProductStore.getState();
  if (!store.initialized || store.rawProducts.length === 0) {
    await fetchProducts();
    // Wait for store to be populated
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  const withDetails = product.details
    ? product
    : await useProductStore.getState().getProductByIdWithRefresh(product._id);
  if (!withDetails?.details) return null;

  const productType = (product.type || withDetails.type) as ProductType;
  return { productType, details: withDetails.details as AnyProductDetails };
}

type FormFieldProps = {
  label: string;
  name: string;
  placeholder: string;
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  type?: string;
  required?: boolean;
  min?: string | number;
  max?: string | number;
  step?: string;
  disabled?: boolean;
  className: string;
  error?: string;
};

// Module-level (not created inside the modal), so inputs keep focus while validation
// messages appear and disappear.
const FormField = ({
  label,
  name,
  placeholder,
  value,
  onChange,
  type = 'text',
  required = false,
  min,
  max,
  step,
  disabled = false,
  className,
  error,
}: FormFieldProps) => (
  <div>
    <label className="block text-sm font-medium text-gray-700 mb-1">
      {label} {required && <span className="text-red-500">*</span>}
    </label>
    <input
      name={name}
      placeholder={placeholder}
      type={type}
      value={value}
      onChange={onChange}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      className={className}
    />
    {error && <p className="text-xs text-red-500 mt-1">{error}</p>}
  </div>
);

const ProductFormModal = ({ mode, initialData, onClose }: Props) => {
  const isEdit = mode === 'edit';
  const [isLoading, setIsLoading] = useState(false);
  const [isInitializing, setIsInitializing] = useState(isEdit && !!initialData);
  // Edit mode: the basic fields are known at mount, so they start filled in.
  const [form, setForm] = useState<ProductFormData>(() =>
    isEdit && initialData
      ? basicFormFrom(initialData)
      : { name: '', price: '', stock: '', type: '', discount: '', description: '', image: '' },
  );
  const fetchProducts = useProductStore((state) => state.fetchProducts);

  const [bookFields, setBookFields] = useState<BookFields>({
    author: '',
    pages: '',
    isbn: '',
    publisher: '',
    genre: '',
    language: '',
    publicationDate: '',
  });

  const [flowerFields, setFlowerFields] = useState<FlowerFields>({
    color: '',
    freshness: '',
    lifespan: '',
    season: '',
    careInstructions: '',
    expiryDate: '',
  });

  const [stationaryFields, setStationaryFields] = useState<StationaryFields>({
    brand: '',
    type: '',
    material: '',
    color: '',
    dimensions: {
      height: '',
      width: '',
      depth: '',
    },
  });

  const [errors, setErrors] = useState<Record<string, string>>({});
  // A newly chosen image stays local (preview only) until the product is saved.
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);

  // Free the local preview URL when it is replaced or the modal closes.
  useEffect(() => {
    return () => {
      if (imagePreview) URL.revokeObjectURL(imagePreview);
    };
  }, [imagePreview]);
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  const placeholder = 'Select an option';

  const options = [
    { value: 'book', label: 'Book' },
    { value: 'flower', label: 'Flower' },
    { value: 'stationary', label: 'Stationary' },
  ];

  // Function to format date for input field

  // Edit mode: load the type-specific details (book / flower / stationery fields).
  useEffect(() => {
    if (!isEdit || !initialData) return;
    let cancelled = false;

    loadProductDetails(initialData, fetchProducts)
      .then((loaded) => {
        if (cancelled || !loaded) return;
        const { productType, details } = loaded;
        switch (productType) {
          case 'book':
            setBookFields({
              author: details.author || '',
              pages: details.pages?.toString() || '',
              isbn: details.isbn || '',
              publisher: details.publisher || '',
              genre: details.genre || '',
              language: details.language || '',
              publicationDate: formatDateForInput(details.publicationDate),
            });
            break;

          case 'flower':
            setFlowerFields({
              color: Array.isArray(details.color) ? details.color.join(', ') : details.color || '',
              freshness: details.freshness?.toString() || '',
              lifespan: details.lifespan?.toString() || '',
              season: details.season || '',
              careInstructions: details.careInstructions || '',
              expiryDate: formatDateForInput(details.expiryDate),
            });
            break;

          case 'stationary':
            setStationaryFields({
              brand: details.brand || '',
              type: details.type || '',
              material: details.material || '',
              color: Array.isArray(details.color) ? details.color.join(', ') : details.color || '',
              dimensions: {
                height: details.dimensions?.height?.toString() || '',
                width: details.dimensions?.width?.toString() || '',
                depth: details.dimensions?.depth?.toString() || '',
              },
            });
            break;
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Error populating data:', err);
        toast.error('Failed to load some product details');
      })
      .finally(() => {
        if (!cancelled) setIsInitializing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isEdit, initialData, fetchProducts]);

  // Optimized validation function - only validates specific fields when needed
  const validateField = useCallback(
    (fieldName: string, value: string, formData?: ProductFormData) => {
      const currentForm = formData || form;

      switch (fieldName) {
        case 'name':
          return !value ? 'Name is required' : '';
        case 'price':
          if (!value) return 'Price is required';
          if (parseFloat(value) <= 0) return 'Price must be greater than 0';
          return '';
        case 'stock':
          if (!value) return 'Stock is required';
          if (parseInt(value) < 0) return 'Stock cannot be negative';
          return '';
        case 'type':
          return !value ? 'Product type is required' : '';
        case 'image':
          if (!value) return 'Product image is required';
          const imageUrlPattern = /^https?:\/\//;
          if (!imageUrlPattern.test(value)) return 'Invalid image URL';
          return '';

        // Book fields
        case 'author':
          return currentForm.type === 'book' && !value ? 'Author is required' : '';
        case 'isbn':
          if (currentForm.type === 'book') {
            if (!value) return 'ISBN is required';
            if (value.length !== 13) return 'ISBN must be 13 characters';
          }
          return '';
        case 'pages':
          if (currentForm.type === 'book') {
            if (!value) return 'Number of pages is required';
            if (parseInt(value) <= 0) return 'Pages must be greater than 0';
          }
          return '';

        // Flower fields
        case 'flowerColor':
          return currentForm.type === 'flower' && !value ? 'Color is required' : '';
        case 'freshness':
          if (currentForm.type === 'flower') {
            if (!value) return 'Freshness is required';
            const freshnessVal = parseFloat(value);
            if (freshnessVal < 0 || freshnessVal > 100)
              return 'Freshness must be between 0 and 100';
          }
          return '';
        case 'lifespan':
          if (currentForm.type === 'flower') {
            if (!value) return 'Lifespan is required';
            if (parseInt(value) <= 0) return 'Lifespan must be greater than 0';
          }
          return '';

        // Stationary fields
        case 'stationaryType':
          return currentForm.type === 'stationary' && !value ? 'Type is required' : '';
        case 'stationaryColor':
          return currentForm.type === 'stationary' && !value ? 'Color is required' : '';
        case 'height':
        case 'width':
        case 'depth':
          return currentForm.type === 'stationary' && !value
            ? `${fieldName.charAt(0).toUpperCase() + fieldName.slice(1)} is required`
            : '';

        default:
          return '';
      }
    },
    [form],
  );

  // Validate all fields for form submission
  const validateAllFields = useCallback(() => {
    const newErrors: Record<string, string> = {};

    // Common fields
    newErrors.name = validateField('name', form.name);
    newErrors.price = validateField('price', form.price);
    newErrors.stock = validateField('stock', form.stock);
    newErrors.type = validateField('type', form.type);
    newErrors.image = imageFile ? '' : validateField('image', form.image);

    // Type-specific validation
    if (form.type === 'book') {
      newErrors.author = validateField('author', bookFields.author);
      newErrors.isbn = validateField('isbn', bookFields.isbn);
      newErrors.pages = validateField('pages', bookFields.pages);
    } else if (form.type === 'flower') {
      newErrors.flowerColor = validateField('flowerColor', flowerFields.color);
      newErrors.freshness = validateField('freshness', flowerFields.freshness);
      newErrors.lifespan = validateField('lifespan', flowerFields.lifespan);
    } else if (form.type === 'stationary') {
      newErrors.stationaryType = validateField('stationaryType', stationaryFields.type);
      newErrors.stationaryColor = validateField('stationaryColor', stationaryFields.color);
      newErrors.height = validateField('height', stationaryFields.dimensions.height);
      newErrors.width = validateField('width', stationaryFields.dimensions.width);
      newErrors.depth = validateField('depth', stationaryFields.dimensions.depth);
    }

    // Filter out empty errors
    const filteredErrors = Object.fromEntries(
      Object.entries(newErrors).filter(([, value]) => value !== ''),
    );

    setErrors(filteredErrors);
    return Object.keys(filteredErrors).length === 0;
  }, [form, imageFile, bookFields, flowerFields, stationaryFields, validateField]);

  // Memoized input classes to prevent unnecessary recalculations
  const getInputClasses = useMemo(() => {
    return (fieldName: string) => {
      const hasError = touched[fieldName] && errors[fieldName];
      return `w-full border ${hasError ? 'border-red-500' : 'border-gray-300'} p-2.5 rounded-lg focus:ring-2 focus:ring-[#9c6b63]/30 ${hasError ? 'focus:border-red-500' : 'focus:border-[#9c6b63]'} outline-none transition duration-200`;
    };
  }, [touched, errors]);

  // Choosing an image only previews it locally; it is uploaded when the product is saved.
  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (!validTypes.includes(file.type)) {
      toast.error('Please upload a valid image file (JPEG, PNG, GIF, WEBP)');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image must be less than 5MB');
      return;
    }

    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
    setTouched((prev) => ({ ...prev, image: true }));
    setErrors((prev) => ({ ...prev, image: '' }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateAllFields()) {
      const allFields = [
        'name',
        'price',
        'stock',
        'type',
        'image',
        ...(form.type === 'book' ? ['author', 'isbn', 'pages'] : []),
        ...(form.type === 'flower' ? ['flowerColor', 'freshness', 'lifespan'] : []),
        ...(form.type === 'stationary'
          ? ['stationaryType', 'stationaryColor', 'height', 'width', 'depth']
          : []),
      ];

      const newTouched: Record<string, boolean> = {};
      allFields.forEach((field) => {
        newTouched[field] = true;
      });

      setTouched(newTouched);
      toast.error('Please fix the errors in the form');
      return;
    }

    setIsLoading(true);

    const typeRef = form.type.charAt(0).toUpperCase() + form.type.slice(1);
    const productData = {
      ...form,
      typeRef,
      price: parseFloat(form.price),
      stock: parseInt(form.stock),
      discount: form.discount ? parseFloat(form.discount) : 0,
      Description: form.description, // Asigură-te că folosești numele corect
    };

    let refData = {};
    let endpoint = '';

    // PENTRU EDIT: Folosește refId din initialData sau găsește-l din store
    let targetRefId = '';

    if (isEdit) {
      console.log('=== DETERMINING TARGET REF ID ===');

      const { rawProducts } = useProductStore.getState();
      const rawProduct = rawProducts.find((p) => p._id === initialData?._id);

      console.log('rawProduct found:', !!rawProduct);
      console.log(
        'rawProduct details:',
        rawProduct
          ? {
              _id: rawProduct._id,
              refId: rawProduct.refId,
              type: rawProduct.type,
              name: rawProduct.name,
            }
          : 'NOT FOUND',
      );

      if (rawProduct?.refId) {
        targetRefId = rawProduct.refId;
        console.log('✅ Using refId from rawProduct:', targetRefId);
      } else {
        console.error('❌ No refId found in rawProduct');
        console.log(
          'Available rawProducts:',
          rawProducts.map((p) => ({
            _id: p._id,
            refId: p.refId,
            name: p.name,
            type: p.type,
          })),
        );
        toast.error('Cannot find product reference ID for editing');
        setIsLoading(false);
        return;
      }

      console.log('=== END DETERMINING TARGET REF ID ===');
    }

    switch (form.type) {
      case 'book':
        refData = {
          book: {
            author: bookFields.author,
            pages: parseInt(bookFields.pages),
            isbn: bookFields.isbn,
            publisher: bookFields.publisher || undefined,
            genre: bookFields.genre || undefined,
            language: bookFields.language || undefined,
            // FIXED: Properly handle date conversion
            publicationDate: bookFields.publicationDate
              ? new Date(bookFields.publicationDate).toISOString()
              : undefined,
          },
          product: productData,
        };
        endpoint = isEdit ? `/api/product/book/${targetRefId}` : '/api/product/book';
        break;

      case 'flower':
        refData = {
          flower: {
            color: flowerFields.color,
            freshness: parseFloat(flowerFields.freshness),
            lifespan: parseInt(flowerFields.lifespan),
            season: flowerFields.season || undefined,
            careInstructions: flowerFields.careInstructions || undefined,
            // FIXED: Properly handle date conversion
            expiryDate: flowerFields.expiryDate
              ? new Date(flowerFields.expiryDate).toISOString()
              : undefined,
          },
          product: productData,
        };
        endpoint = isEdit ? `/api/product/flower/${targetRefId}` : '/api/product/flower';
        break;

      case 'stationary':
        refData = {
          stationary: {
            brand: stationaryFields.brand || undefined,
            // FIXED: Ensure color is always an array
            color: stationaryFields.color
              ? stationaryFields.color
                  .split(',')
                  .map((c) => c.trim())
                  .filter(Boolean)
              : [],
            type: stationaryFields.type,
            dimensions: {
              height: parseFloat(stationaryFields.dimensions.height),
              width: parseFloat(stationaryFields.dimensions.width),
              depth: parseFloat(stationaryFields.dimensions.depth),
            },
            material: stationaryFields.material || undefined,
          },
          product: productData,
        };
        endpoint = isEdit ? `/api/product/stationary/${targetRefId}` : '/api/product/stationary';
        break;
    }

    // Upload the newly chosen image now, right before saving (signed, admin-only upload).
    let uploadedUrl: string | null = null;
    if (imageFile) {
      try {
        uploadedUrl = (await uploadFile(imageFile, 'products')).url;
        productData.image = uploadedUrl;
      } catch (uploadError) {
        console.error('Image upload error:', uploadError);
        toast.error('Image upload failed. The product was not saved.');
        setIsLoading(false);
        return;
      }
    }

    try {
      const res = await fetch(endpoint, {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(refData),
      });

      const result = await res.json();

      if (!res.ok) {
        // The product wasn't saved, so the image just uploaded isn't used by anything.
        await discardUpload(uploadedUrl);
        const errorDetails = result.errors
          ? JSON.stringify(result.errors, null, 2)
          : result.message || result.error;
        toast.error(`Error: ${errorDetails}`);
        setIsLoading(false);
        return;
      }
      setImageFile(null);

      toast.success(`Product ${isEdit ? 'updated' : 'created'} successfully!`);

      // FIXED: Force complete refresh of the store
      try {
        console.log('🔄 Forcing complete store refresh...');

        // Get store instance
        const store = useProductStore.getState();

        // Clear current data to force fresh fetch
        store.setProducts([]);

        // Reset store state
        useProductStore.setState({
          rawProducts: [],
          allProducts: [],
          products: [],
          filteredProducts: [],
          initialized: false,
          loading: false,
          error: null,
        });

        // Wait a moment for state to clear
        await new Promise((resolve) => setTimeout(resolve, 100));

        // Force fresh fetch with cache busting
        await fetch('/api/product', {
          cache: 'no-store',
          headers: {
            'Cache-Control': 'no-cache',
          },
        }).then(async (response) => {
          if (response.ok) {
            // Trigger store refresh
            await fetchProducts();

            // Ensure filters are reapplied
            setTimeout(() => {
              store.applyFilters();
            }, 100);
          }
        });

        console.log('✅ Store refresh completed');

        // Close modal after successful refresh
        onClose();
      } catch (fetchError) {
        console.error('Error refreshing products:', fetchError);
        toast.error('Product was saved but there was an error refreshing the product list');
        // Still close the modal since the save was successful
        onClose();
      }
    } catch (err) {
      console.error('Submission error:', err);
      await discardUpload(uploadedUrl);
      toast.error('Network or server error. Please try again.');
      setIsLoading(false);
    }
  };

  // Styling and error message for one field (see the module-level FormField).
  const fieldProps = (name: string) => ({
    className: getInputClasses(name),
    error: touched[name] ? errors[name] || undefined : undefined,
  });

  // Show loading state while initializing data
  if (isInitializing) {
    return (
      <div className="fixed inset-0 z-50 bg-black/60 flex justify-center items-center p-4">
        <div className="bg-white rounded-xl shadow-xl max-w-lg w-full p-6 flex flex-col items-center justify-center h-48">
          <svg
            className="animate-spin h-8 w-8 text-[#9c6b63] mb-4"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            ></circle>
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            ></path>
          </svg>
          <p className="text-gray-600">Loading product data...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex justify-center items-center p-4 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-xl max-w-lg w-full p-6 relative max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-white pb-4 flex justify-between items-center border-b border-gray-200">
          <h2 className="text-2xl font-bold text-gray-800">
            {isEdit ? 'Edit product' : 'Add new product'}
          </h2>
          <button
            onClick={onClose}
            className="text-gray-500 hover:text-gray-800 hover:bg-gray-100 p-2 rounded-full transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 mt-4 text-neutral-600">
          <div className="space-y-4">
            <h3 className="font-medium text-gray-700">General info</h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                {...fieldProps('name')}
                label="Name"
                name="name"
                placeholder="Product name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Product type <span className="text-red-500">*</span>
                </label>
                <Listbox
                  value={form.type}
                  name="type"
                  disabled={isEdit}
                  onChange={(value) => setForm({ ...form, type: value as ProductType })}
                >
                  <ListboxButton
                    className={`${getInputClasses('type')} ${isEdit ? 'bg-gray-100 text-gray-500' : ''} flex justify-center cursor-pointer`}
                  >
                    {options.find((o) => o.value === form.type)?.label || placeholder}
                    <ChevronsUpDown className="w-5 h-5  pt-1 text-gray-600 " />
                  </ListboxButton>

                  <ListboxOptions className="absolute mt-1 max-h-60 w-full overflow-auto rounded-md bg-white border border-gray-300 shadow-md text-sm z-10">
                    {options.map((option) => (
                      <ListboxOption
                        key={option.value}
                        value={option.value}
                        className={({ active }: { active: boolean }) =>
                          `cursor-pointer px-4 py-2 transition-colors duration-100 ${
                            active ? 'bg-[#f5e1dd] text-[#9c6b63]' : 'text-gray-700'
                          }`
                        }
                      >
                        {option.label}
                      </ListboxOption>
                    ))}
                  </ListboxOptions>
                </Listbox>
                {touched.type && errors.type && (
                  <p className="text-xs text-red-500 mt-1">{errors.type}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                {...fieldProps('price')}
                label="Price ($)"
                name="price"
                placeholder="Price"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
                type="number"
                step="0.01"
                min="0.01"
                required
              />

              <FormField
                {...fieldProps('stock')}
                label="Stock"
                name="stock"
                placeholder="Available stock"
                value={form.stock}
                onChange={(e) => setForm({ ...form, stock: e.target.value })}
                type="number"
                min="0"
                required
              />
            </div>
            <FormField
              {...fieldProps('discount')}
              label="Discount (%)"
              name="discount"
              placeholder="Discount percentage"
              value={form.discount?.toString() || ''}
              onChange={(e) => setForm({ ...form, discount: e.target.value })}
              type="number"
              min="0"
            />

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Product Image <span className="text-red-500">*</span>
              </label>
              <div className="relative group border-2 border-dashed border-neutral-300 rounded-lg p-4 bg-neutral-50 hover:bg-neutral-100 transition">
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageSelect}
                  className="absolute inset-0 opacity-0 cursor-pointer z-10"
                />
                {imagePreview || form.image ? (
                  <div className="relative w-full h-48 overflow-hidden rounded-md">
                    <Image
                      src={imagePreview ?? form.image}
                      alt="Product image preview"
                      fill
                      unoptimized
                      sizes="(max-width: 640px) 100vw, 512px"
                      className="object-cover object-center transition group-hover:scale-105"
                    />
                    <div className="absolute bottom-0 left-0 right-0 bg-black/50 text-white text-center text-xs py-1">
                      {imageFile
                        ? 'Uploaded when you save · click to change'
                        : 'Click to change image'}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center h-32 text-neutral-400">
                    <Upload size={24} className="mb-1" />
                    <p className="text-sm">Click to upload product image</p>
                  </div>
                )}
              </div>
              {touched.image && errors.image && (
                <p className="text-xs text-red-500 mt-1">{errors.image}</p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
              <textarea
                name="description"
                placeholder="Product description"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                rows={3}
                className="w-full border border-gray-300 p-2.5 rounded-lg focus:ring-2 focus:ring-[#9c6b63]/30 focus:border-[#9c6b63] outline-none"
              />
            </div>
          </div>

          {/* Type-specific fields */}
          {form.type && (
            <div className="mt-8 pt-6 border-t border-gray-200">
              <h3 className="font-medium text-gray-700 mb-4">
                {form.type === 'book'
                  ? 'Book details'
                  : form.type === 'flower'
                    ? 'Flower details'
                    : form.type === 'stationary'
                      ? 'Stationary details'
                      : ''}
              </h3>

              {/* Book-specific fields */}
              {form.type === 'book' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <FormField
                      {...fieldProps('author')}
                      label="Author"
                      name="author"
                      placeholder="Book author"
                      value={bookFields.author}
                      onChange={(e) => setBookFields({ ...bookFields, author: e.target.value })}
                      required
                    />

                    <FormField
                      {...fieldProps('isbn')}
                      label="ISBN"
                      name="isbn"
                      placeholder="13-digit ISBN"
                      value={bookFields.isbn}
                      onChange={(e) => setBookFields({ ...bookFields, isbn: e.target.value })}
                      required
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <FormField
                      {...fieldProps('pages')}
                      label="Pages"
                      name="pages"
                      placeholder="Number of pages"
                      value={bookFields.pages}
                      onChange={(e) => setBookFields({ ...bookFields, pages: e.target.value })}
                      type="number"
                      min="1"
                      required
                    />

                    <FormField
                      {...fieldProps('publisher')}
                      label="Publisher"
                      name="publisher"
                      placeholder="Publisher name"
                      value={bookFields.publisher}
                      onChange={(e) => setBookFields({ ...bookFields, publisher: e.target.value })}
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <FormField
                      {...fieldProps('genre')}
                      label="Genre"
                      name="genre"
                      placeholder="Book genre"
                      value={bookFields.genre}
                      onChange={(e) => setBookFields({ ...bookFields, genre: e.target.value })}
                    />

                    <FormField
                      {...fieldProps('language')}
                      label="Language"
                      name="language"
                      placeholder="Book language"
                      value={bookFields.language}
                      onChange={(e) => setBookFields({ ...bookFields, language: e.target.value })}
                    />
                  </div>

                  <FormField
                    {...fieldProps('publicationDate')}
                    label="Publication Date"
                    name="publicationDate"
                    placeholder="Publication date"
                    value={bookFields.publicationDate}
                    onChange={(e) =>
                      setBookFields({ ...bookFields, publicationDate: e.target.value })
                    }
                    type="date"
                  />
                </div>
              )}

              {/* Flower-specific fields */}
              {form.type === 'flower' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <FormField
                      {...fieldProps('flowerColor')}
                      label="Color"
                      name="flowerColor"
                      placeholder="Flower color"
                      value={flowerFields.color}
                      onChange={(e) => setFlowerFields({ ...flowerFields, color: e.target.value })}
                      required
                    />

                    <FormField
                      {...fieldProps('freshness')}
                      label="Freshness (%)"
                      name="freshness"
                      placeholder="Freshness percentage"
                      value={flowerFields.freshness}
                      onChange={(e) =>
                        setFlowerFields({ ...flowerFields, freshness: e.target.value })
                      }
                      type="number"
                      min="0"
                      max="100"
                      step="0.1"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <FormField
                      {...fieldProps('lifespan')}
                      label="Lifespan (days)"
                      name="lifespan"
                      placeholder="Lifespan in days"
                      value={flowerFields.lifespan}
                      onChange={(e) =>
                        setFlowerFields({ ...flowerFields, lifespan: e.target.value })
                      }
                      type="number"
                      min="1"
                      required
                    />

                    <FormField
                      {...fieldProps('season')}
                      label="Season"
                      name="season"
                      placeholder="Growing season"
                      value={flowerFields.season}
                      onChange={(e) => setFlowerFields({ ...flowerFields, season: e.target.value })}
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Care Instructions
                    </label>
                    <textarea
                      name="careInstructions"
                      placeholder="Care instructions for the flower"
                      value={flowerFields.careInstructions}
                      onChange={(e) =>
                        setFlowerFields({ ...flowerFields, careInstructions: e.target.value })
                      }
                      rows={3}
                      className="w-full border border-gray-300 p-2.5 rounded-lg focus:ring-2 focus:ring-[#9c6b63]/30 focus:border-[#9c6b63] outline-none"
                    />
                  </div>

                  <FormField
                    {...fieldProps('expiryDate')}
                    label="Expiry Date"
                    name="expiryDate"
                    placeholder="Expiry date"
                    value={flowerFields.expiryDate}
                    onChange={(e) =>
                      setFlowerFields({ ...flowerFields, expiryDate: e.target.value })
                    }
                    type="date"
                  />
                </div>
              )}

              {/* Stationary-specific fields */}
              {form.type === 'stationary' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <FormField
                      {...fieldProps('brand')}
                      label="Brand"
                      name="brand"
                      placeholder="Brand name"
                      value={stationaryFields.brand}
                      onChange={(e) =>
                        setStationaryFields({ ...stationaryFields, brand: e.target.value })
                      }
                    />

                    <FormField
                      {...fieldProps('stationaryType')}
                      label="Type"
                      name="stationaryType"
                      placeholder="Stationary type"
                      value={stationaryFields.type}
                      onChange={(e) =>
                        setStationaryFields({ ...stationaryFields, type: e.target.value })
                      }
                      required
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <FormField
                      {...fieldProps('material')}
                      label="Material"
                      name="material"
                      placeholder="Material"
                      value={stationaryFields.material}
                      onChange={(e) =>
                        setStationaryFields({ ...stationaryFields, material: e.target.value })
                      }
                    />

                    <FormField
                      {...fieldProps('stationaryColor')}
                      label="Color"
                      name="stationaryColor"
                      placeholder="Color (comma separated)"
                      value={stationaryFields.color}
                      onChange={(e) =>
                        setStationaryFields({ ...stationaryFields, color: e.target.value })
                      }
                      required
                    />
                  </div>

                  <div className="space-y-2">
                    <h4 className="font-medium text-gray-700">Dimensions</h4>
                    <div className="grid grid-cols-3 gap-4">
                      <FormField
                        {...fieldProps('height')}
                        label="Height"
                        name="height"
                        placeholder="Height"
                        value={stationaryFields.dimensions.height}
                        onChange={(e) =>
                          setStationaryFields({
                            ...stationaryFields,
                            dimensions: { ...stationaryFields.dimensions, height: e.target.value },
                          })
                        }
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                      />

                      <FormField
                        {...fieldProps('width')}
                        label="Width"
                        name="width"
                        placeholder="Width"
                        value={stationaryFields.dimensions.width}
                        onChange={(e) =>
                          setStationaryFields({
                            ...stationaryFields,
                            dimensions: { ...stationaryFields.dimensions, width: e.target.value },
                          })
                        }
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                      />

                      <FormField
                        {...fieldProps('depth')}
                        label="Depth"
                        name="depth"
                        placeholder="Depth"
                        value={stationaryFields.dimensions.depth}
                        onChange={(e) =>
                          setStationaryFields({
                            ...stationaryFields,
                            dimensions: { ...stationaryFields.dimensions, depth: e.target.value },
                          })
                        }
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Form Actions */}
          <div className="flex gap-3 pt-6 border-t border-gray-200">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2.5 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
              disabled={isLoading}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isLoading}
              className="flex-1 px-4 py-2.5 bg-[#9c6b63] text-white rounded-lg hover:bg-[#8a5a52] disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
            >
              {isLoading ? (
                <>
                  <svg
                    className="animate-spin h-4 w-4"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    ></circle>
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    ></path>
                  </svg>
                  {isEdit ? 'Updating...' : 'Creating...'}
                </>
              ) : isEdit ? (
                'Update Product'
              ) : (
                'Create Product'
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ProductFormModal;
