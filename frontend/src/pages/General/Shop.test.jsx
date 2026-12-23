import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { screen, waitFor, fireEvent, act } from '@testing-library/react';
import { renderWithProviders } from '../../test/test-utils';
import Shop from './Shop';
import { server } from '../../test/mocks/server';
import { http, HttpResponse } from 'msw';
import useAuthStore from '../../store/useAuthStore';
import toast from 'react-hot-toast';
import { loadCropper } from '../../utils/loadCropper';

vi.mock('../../utils/loadCropper', () => ({
  loadCropper: vi.fn(),
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const mockRefreshUser = vi.fn().mockResolvedValue();

// Stand-in for Cropper.js: records how the wallpaper cropper is built.
const croppers = [];
class FakeCropper {
  constructor(element, options) {
    this.element = element;
    this.options = options;
    this.destroy = vi.fn();
    this.getCroppedCanvas = vi.fn(() => ({
      toBlob: (callback) => callback(new Blob(['jpeg'], { type: 'image/jpeg' })),
    }));
    croppers.push(this);
  }
}

describe('Shop', () => {
  beforeEach(() => {
    croppers.length = 0;
    loadCropper.mockResolvedValue(FakeCropper);
    useAuthStore.setState({
      user: {
        id: 1,
        username: 'testuser',
        role: 'student',
        packets: 100,
        chat_font_color: '#ff0000',
        animated_border_speed: 'normal'
      },
      refreshUser: mockRefreshUser
    });

    server.use(
      http.get('*/api/shop/items', () => {
        return HttpResponse.json([
          { id: 1, name: 'Profile Theme', description: 'desc', base_price: 10, is_purchased: false },
          { id: 2, name: 'Chat Font Color', description: 'desc', base_price: 20, is_purchased: true },
          { id: 3, name: 'Animated Profile Border', description: 'desc', base_price: 150, is_purchased: true },
          { id: 4, name: 'Custom Profile Wallpaper', description: 'desc', base_price: 30, is_purchased: true },
          { id: 5, name: 'Auto Challenge Claimer', description: 'desc', base_price: 40, is_purchased: true },
          { id: 6, name: 'Auto Bitshift', description: 'desc', base_price: 50, is_purchased: true },
          { id: 7, name: 'Permanent Double Duck', description: 'desc', base_price: 60, is_purchased: true },
        ]);
      }),
      http.post('*/api/shop/purchase/:id', ({ params }) => {
        if (params.id === '1') {
          return HttpResponse.json({ success: true });
        }
        return HttpResponse.json({ message: 'Failed to purchase Error Item' }, { status: 400 });
      }),
      http.put('*/api/shop/configure', () => {
        return HttpResponse.json({ success: true });
      }),
      http.post('*/user/api/profile-wallpaper', () => {
        return HttpResponse.json({ success: true });
      })
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders loading state initially', () => {
    renderWithProviders(<Shop />);
    expect(screen.getByTestId("shop-loading")).toBeInTheDocument();
  });

  it('renders items and handles purchase success', async () => {
    renderWithProviders(<Shop />);

    await waitFor(() => {
      expect(screen.getByText('Theme')).toBeInTheDocument();
    });

    const purchaseButtons = screen.getAllByText('10 Packets');
    expect(purchaseButtons.length).toBeGreaterThan(0);
    
    fireEvent.click(purchaseButtons[0]);

    await waitFor(() => {
      
    });
  });

  it('disables every purchase button while one purchase is in flight and posts once', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let posts = 0;
    server.use(
      http.get('*/api/shop/items', () => HttpResponse.json([
        { id: 21, name: 'Item A', description: 'desc', base_price: 10, is_purchased: false },
        { id: 22, name: 'Item B', description: 'desc', base_price: 20, is_purchased: false },
      ])),
      http.post('*/api/shop/purchase/:id', async () => {
        posts += 1;
        await gate;
        return HttpResponse.json({ success: true });
      })
    );

    renderWithProviders(<Shop />);
    const first = (await screen.findByText('10 Packets')).closest('button');
    const second = screen.getByText('20 Packets').closest('button');

    fireEvent.click(first);
    fireEvent.click(first);
    fireEvent.click(second);

    await waitFor(() => expect(second).toBeDisabled());
    expect(first).toBeDisabled();
    expect(posts).toBe(1);

    release();
    await waitFor(() => expect(first).not.toBeDisabled());
    expect(second).not.toBeDisabled();
  });

  it('handles purchase error', async () => {
    server.use(
      http.get('*/api/shop/items', () => {
        return HttpResponse.json([
          { id: 99, name: 'Error Item', description: 'desc', base_price: 10, is_purchased: false },
        ]);
      })
    );

    renderWithProviders(<Shop />);

    await waitFor(() => {
      expect(screen.getByText('Error Item')).toBeInTheDocument();
    });

    const purchaseButton = screen.getByText('10 Packets');
    fireEvent.click(purchaseButton);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to purchase Error Item');
    });
  });

  it('shows the server state after a purchase whose reply never arrived', async () => {
    let owned = false;
    server.use(
      http.get('*/api/shop/items', () => HttpResponse.json([
        { id: 31, name: 'Lost Reply', description: 'desc', base_price: 10, is_purchased: owned },
      ])),
      http.post('*/api/shop/purchase/:id', () => {
        owned = true;
        return HttpResponse.error();
      })
    );

    renderWithProviders(<Shop />);
    fireEvent.click(await screen.findByText('10 Packets'));

    expect(await screen.findByRole('button', { name: 'Owned' })).toBeInTheDocument();
    expect(screen.queryByText('10 Packets')).not.toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith('Failed to purchase Lost Reply');
    expect(mockRefreshUser).toHaveBeenCalled();
  });

  it('lists prices without trailing zeros', async () => {
    server.use(
      http.get('*/api/shop/items', () => {
        return HttpResponse.json([
          { id: 11, name: 'Cheap Item', description: 'desc', base_price: 0.01, is_purchased: false },
          { id: 12, name: 'Mid Item', description: 'desc', base_price: 0.05, is_purchased: false },
          { id: 13, name: 'Odd Item', description: 'desc', base_price: 0.015, is_purchased: false },
          { id: 14, name: 'Tiny Item', description: 'desc', base_price: 0.008, is_purchased: false },
          { id: 15, name: 'Fine Item', description: 'desc', base_price: 0.0125, is_purchased: false },
        ]);
      })
    );

    renderWithProviders(<Shop />);

    for (const price of ['0.01', '0.05', '0.015', '0.008', '0.0125']) {
      expect(await screen.findByText(`${price} Packets`)).toBeInTheDocument();
    }
    expect(screen.queryByText('0.010 Packets')).not.toBeInTheDocument();
    expect(screen.queryByText('0.050 Packets')).not.toBeInTheDocument();
  });

  it('handles changing chat font color', async () => {
    renderWithProviders(<Shop />);

    await waitFor(() => {
      expect(document.querySelector('input[type="color"]')).toBeInTheDocument();
    });

    const colorInputs = document.querySelectorAll('input[type="color"]');
    expect(colorInputs.length).toBeGreaterThan(1);
    
    // The second input is the one in the actions section which has the onBlur handler
    const actionColorInput = colorInputs[1];
    fireEvent.change(actionColorInput, { target: { value: '#00ff00' } });
    fireEvent.blur(actionColorInput); // trigger handleColorSubmit

    await waitFor(() => {
      expect(mockRefreshUser).toHaveBeenCalled();
    });
  });

  it('handles changing border color', async () => {
    renderWithProviders(<Shop />);

    await waitFor(() => {
      expect(screen.getByText('Animated Border')).toBeInTheDocument();
    });

    // The animated border color input is the first color input with value '#fac815' or similar, 
    // or we can find it by looking at the specific test structure.
    // There are color inputs in Shop, let's just find the one that triggers handleBorderColorSubmit
    // It's the one that is associated with RGB Color
    await waitFor(() => {
      expect(screen.getByText('RGB Color:')).toBeInTheDocument();
    });

    // Let's just find the first number input to change RGB.
    const numberInputs = document.querySelectorAll('input[type="number"]');
    
    // The red channel input
    if (numberInputs.length > 0) {
      fireEvent.change(numberInputs[0], { target: { value: '255' } });
      fireEvent.blur(numberInputs[0]); // triggers handleBorderColorSubmit
    }

    await waitFor(() => {
      expect(mockRefreshUser).toHaveBeenCalled();
    });
  });

  it('saves the border colour when a slider is changed by keyboard or left', async () => {
    renderWithProviders(<Shop />);
    const red = await screen.findByRole('slider', { name: 'Red channel' });
    const saved = [];
    server.use(http.put('*/api/shop/configure', async ({ request }) => {
      saved.push(await request.json());
      return HttpResponse.json({ success: true });
    }));

    fireEvent.change(red, { target: { value: '10' } });
    fireEvent.keyUp(red, { key: 'Tab' });
    expect(saved).toHaveLength(0);
    fireEvent.keyUp(red, { key: 'ArrowRight' });
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ perk_name: 'animated_border_color' });

    fireEvent.blur(red);
    await waitFor(() => expect(saved).toHaveLength(2));
  });

  it('opens an item description from a focusable button, not only on hover', async () => {
    renderWithProviders(<Shop />);
    const info = await screen.findByRole('button', { name: 'Chat Font Color' });
    expect(info).toHaveAttribute('aria-expanded', 'false');

    fireEvent.keyDown(info, { key: 'Enter' });
    expect(info).toHaveAttribute('aria-expanded', 'true');
    expect(info.closest('.shop-item-card').querySelector('.shop-item-info')).toHaveTextContent('desc');
    fireEvent.click(info);
    expect(info).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows a retry, not a blank page, when the items cannot be loaded', async () => {
    let fail = true;
    server.use(http.get('*/api/shop/items', () => (
      fail ? HttpResponse.json({ error: 'down' }, { status: 500 })
        : HttpResponse.json([{ id: 1, name: 'Profile Theme', description: 'desc', base_price: 10, is_purchased: false }])
    )));
    renderWithProviders(<Shop />);

    expect(await screen.findByText('Could not load the shop')).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith('Failed to load shop items');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Theme')).toBeInTheDocument();
  });

  it('says so when the shop has no items', async () => {
    server.use(http.get('*/api/shop/items', () => HttpResponse.json([])));
    renderWithProviders(<Shop />);

    expect(await screen.findByText('No items')).toBeInTheDocument();
  });

  it('names the red, green and blue border colour controls', async () => {
    renderWithProviders(<Shop />);
    await waitFor(() => {
      expect(screen.getByText('RGB Color:')).toBeInTheDocument();
    });

    ['Red', 'Green', 'Blue'].forEach((label) => {
      expect(screen.getByRole('slider', { name: `${label} channel` })).toBeInTheDocument();
      expect(screen.getByRole('spinbutton', { name: `${label} channel value` })).toBeInTheDocument();
    });
  });

  it('handles wallpaper upload (clicking the button)', async () => {
    renderWithProviders(<Shop />);

    await waitFor(() => {
      expect(screen.queryByText(/Upload Wallpaper/i)).toBeInTheDocument();
    });

    const file = new File(['hello'], 'hello.png', { type: 'image/png' });
    const input = document.querySelector('input[type="file"]');
    
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });

    // After the file is selected, the upload section should still be visible
    expect(screen.queryByText(/Upload Wallpaper/i)).toBeInTheDocument();
  });

  describe('Claim Ducks bookmarklet', () => {
    afterEach(() => vi.unstubAllEnvs());

    const bookmarkletHref = async () => {
      renderWithProviders(<Shop />);
      const link = await screen.findByText('Claim Ducks');
      return link.getAttribute('href');
    };

    it('submits to this page origin when VITE_API_URL is unset', async () => {
      vi.stubEnv('VITE_API_URL', '');
      expect(await bookmarkletHref()).toContain(`'${window.location.origin}/challenge/submit?url='`);
    });

    it('submits to the configured API origin, without doubling the slash', async () => {
      vi.stubEnv('VITE_API_URL', 'https://api.example.com/');
      expect(await bookmarkletHref()).toContain("'https://api.example.com/challenge/submit?url='");
    });
  });

  describe('wallpaper preview avatar', () => {
    afterEach(() => vi.unstubAllEnvs());

    const previewAvatar = async (profilePictureUrl) => {
      useAuthStore.setState({
        user: { id: 1, username: 'testuser', role: 'student', packets: 100, profile_picture_url: profilePictureUrl },
      });
      renderWithProviders(<Shop />);
      await screen.findByText(/Upload Wallpaper/i);
      return document.querySelector('.wallpaper-preview .mini-avatar img').getAttribute('src');
    };

    it('keeps the bundled default avatar on the frontend host when the API is on another origin', async () => {
      vi.stubEnv('VITE_API_URL', 'https://api.example.com');
      expect(await previewAvatar('/static/images/Default_pfp.jpg')).toBe('/static/images/Default_pfp.jpg');
    });

    it('loads an uploaded avatar from the API origin', async () => {
      vi.stubEnv('VITE_API_URL', 'https://api.example.com');
      expect(await previewAvatar('/user/profile_pictures/me.png')).toBe('https://api.example.com/user/profile_pictures/me.png');
    });

    it('leaves an absolute avatar URL alone', async () => {
      vi.stubEnv('VITE_API_URL', 'https://api.example.com');
      expect(await previewAvatar('https://cdn.example.com/me.png')).toBe('https://cdn.example.com/me.png');
    });

    it('falls back to the bundled default avatar when the user has no picture URL', async () => {
      expect(await previewAvatar(undefined)).toBe('/static/images/Default_pfp.jpg');
    });
  });

  describe('wallpaper cropping', () => {
    const pickWallpaper = async (file) => {
      renderWithProviders(<Shop />);
      await screen.findByText(/Upload Wallpaper/i);
      fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [file] } });
    };

    it('refuses a source image over 25MB without reading it', async () => {
      const file = new File(['x'], 'huge.png', { type: 'image/png' });
      Object.defineProperty(file, 'size', { value: 25 * 1024 * 1024 + 1 });

      await pickWallpaper(file);

      expect(toast.error).toHaveBeenCalledWith('That image is too large. The maximum size is 25MB.');
      expect(screen.queryByText('Adjust Wallpaper')).not.toBeInTheDocument();
    });

    it('says so when the file cannot be read', async () => {
      const read = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function fail() {
        this.onerror();
      });

      await pickWallpaper(new File(['x'], 'gone.png', { type: 'image/png' }));

      expect(toast.error).toHaveBeenCalledWith('Could not read that image. Please try again.');
      read.mockRestore();
    });

    const chooseWallpaper = async () => {
      renderWithProviders(<Shop />);
      await waitFor(() => {
        expect(screen.queryByText(/Upload Wallpaper/i)).toBeInTheDocument();
      });
      const file = new File(['hello'], 'hello.png', { type: 'image/png' });
      const input = document.querySelector('input[type="file"]');
      await act(async () => {
        fireEvent.change(input, { target: { files: [file] } });
      });
      await waitFor(() => expect(screen.getByText('Adjust Wallpaper')).toBeInTheDocument());
    };

    it('builds the 4:1 cropper through the shared loader', async () => {
      await chooseWallpaper();

      await waitFor(() => expect(croppers).toHaveLength(1));
      expect(loadCropper).toHaveBeenCalledTimes(1);
      expect(croppers[0].element).toBe(screen.getByAltText('To crop'));
      expect(croppers[0].options).toMatchObject({ aspectRatio: 4, minCropBoxWidth: 300, minCropBoxHeight: 100 });
    });

    it('destroys the cropper when the dialog is cancelled', async () => {
      await chooseWallpaper();
      await waitFor(() => expect(croppers).toHaveLength(1));

      fireEvent.click(screen.getByText('Cancel'));

      await waitFor(() => expect(screen.queryByText('Adjust Wallpaper')).not.toBeInTheDocument());
      expect(croppers[0].destroy).toHaveBeenCalledTimes(1);
    });

    it('reports a cropper that cannot be loaded and closes the dialog', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      loadCropper.mockRejectedValue(new Error('Failed to load the image cropper'));

      await chooseWallpaper().catch(() => {});

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Could not load the image editor. Please try again.');
      });
      await waitFor(() => expect(screen.queryByText('Adjust Wallpaper')).not.toBeInTheDocument());
    });

    it('uploads the cropped wallpaper and closes the dialog', async () => {
      await chooseWallpaper();
      await waitFor(() => expect(croppers).toHaveLength(1));

      fireEvent.click(screen.getByText('Save Changes'));

      await waitFor(() => expect(screen.queryByText('Adjust Wallpaper')).not.toBeInTheDocument());
      expect(mockRefreshUser).toHaveBeenCalledTimes(1);
    });

    it('shows the server error when the wallpaper upload is rejected', async () => {
      server.use(
        http.post('*/user/api/profile-wallpaper', () => HttpResponse.json(
          { status: 'error', data: null, error: 'Wallpaper is too large.' }, { status: 400 }
        ))
      );
      await chooseWallpaper();
      await waitFor(() => expect(croppers).toHaveLength(1));

      fireEvent.click(screen.getByText('Save Changes'));

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Wallpaper is too large.'));
      expect(screen.getByText('Adjust Wallpaper')).toBeInTheDocument();
    });
  });
});
