import React, { useState, useEffect } from 'react';
import { Shield, Unlock, Star, Loader2, ShoppingCart, Palette, Image as ImageIcon, Zap, Bird } from 'lucide-react';
import toast from 'react-hot-toast';
import useAuthStore from '../../store/useAuthStore';
import client from '../../api/client';
import { loadCropper } from '../../utils/loadCropper';
import { getErrorMessage } from '../../utils/apiError';
import { getAbsoluteApiBaseUrl, getApiUrl } from '../../utils/apiUrl';
import './Shop.css'; // Let's use a standard CSS file
import WallpaperCropModal from '../../components/profile/WallpaperCropModal';
import Skeleton from '../../components/common/Skeleton';
import useDocumentTitle from '../../hooks/useDocumentTitle';

const SLIDER_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);

const hexToRgb = (hex) => {
    if (!hex || typeof hex !== 'string' || !hex.startsWith('#') || hex.length !== 7) return {r:250, g:204, b:21};
    let r = parseInt(hex.slice(1, 3), 16) || 0;
    let g = parseInt(hex.slice(3, 5), 16) || 0;
    let b = parseInt(hex.slice(5, 7), 16) || 0;
    return {r, g, b};
};

const rgbToHex = (r, g, b) => {
    const toHex = (n) => {
        const hex = Math.max(0, Math.min(255, n)).toString(16);
        return hex.length === 1 ? '0' + hex : hex;
    };
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
};

const WALLPAPER_SOURCE_MAX_BYTES = 25 * 1024 * 1024;

const Shop = () => {
    useDocumentTitle('Reward shop');
    const { user, refreshUser } = useAuthStore();
    const [items, setItems] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);
    const [purchasingId, setPurchasingId] = useState(null);
    const [infoId, setInfoId] = useState(null);
    const purchasingRef = React.useRef(false);
    const [chatColor, setChatColor] = useState('#fac815');
    const [borderColor, setBorderColor] = useState('#fac815');
    const borderColorRef = React.useRef('#fac815');
    const wallpaperInputRef = React.useRef(null);
    
    const [isCropping, setIsCropping] = useState(false);
    const [cropImage, setCropImage] = useState(null);
    const [isUploadingPic, setIsUploadingPic] = useState(false);
    const cropperRef = React.useRef(null);
    const cropImgRef = React.useRef(null);

    const fullApiUrl = getAbsoluteApiBaseUrl();

    const bookmarkletCode = `javascript:(function(){
        const url = window.location.href;
        if(!url.includes('codecombat.com/play') && !url.includes('ozaria.com/play') && !url.includes('codecombat.com/s/')) {
            alert('🚨 This bookmarklet only works when you are on a CodeCombat or Ozaria level!');
            return;
        }
        const targetUrl = '${fullApiUrl}/challenge/submit?url=' + encodeURIComponent(url);
        try {
            const newWin = window.open(targetUrl, '_blank');
            if(!newWin || newWin.closed || typeof newWin.closed === 'undefined') {
                window.location.href = targetUrl;
            }
        } catch(e) {
            window.location.href = targetUrl;
        }
    })();`.replace(/\n\s+/g, ' ');

    useEffect(() => {
        if (user?.animated_border_color) {
            setBorderColor(user.animated_border_color);
            borderColorRef.current = user.animated_border_color;
        }
    }, [user?.animated_border_color]);

    useEffect(() => {
        if (user?.chat_font_color) {
            setChatColor(user.chat_font_color);
        }
        fetchItems();
    }, [user]);

    const fetchItems = async () => {
        try {
            const response = await client.get('/api/shop/items');
            const sortedItems = response.data.sort((a, b) => {
                return a.base_price - b.base_price;
            });
            setItems(sortedItems);
            setLoadError(false);
        } catch {
            toast.error("Failed to load shop items");
            setLoadError(true);
        } finally {
            setIsLoading(false);
        }
    };

    const handlePurchase = async (itemId, itemName) => {
        if (purchasingRef.current) return;
        purchasingRef.current = true;
        setPurchasingId(itemId);
        try {
            await client.post(`/api/shop/purchase/${itemId}`);
        } catch (error) {
            toast.error(getErrorMessage(error, `Failed to purchase ${itemName}`));
        }
        // A failure too: the server may have completed a purchase whose reply never arrived.
        try {
            await refreshUser();
            await fetchItems();
        } finally {
            purchasingRef.current = false;
            setPurchasingId(null);
        }
    };

    const handleColorChange = (e) => {
        setChatColor(e.target.value);
    };

    const handleColorSubmit = async () => {
        try {
            await client.put(`/api/shop/configure`, {
                perk_name: "chat_font_color",
                value: chatColor
            });
            await refreshUser(); // Sync user state globally
        } catch {
            toast.error("Failed to save color configuration.");
        }
    };

    const handleRgbChange = (channel, value) => {
        const currentRgb = hexToRgb(borderColorRef.current);
        let val = parseInt(value, 10);
        if (isNaN(val)) val = 0;
        val = Math.max(0, Math.min(255, val));
        
        currentRgb[channel] = val;
        const newColor = rgbToHex(currentRgb.r, currentRgb.g, currentRgb.b);
        setBorderColor(newColor);
        borderColorRef.current = newColor;
    };

    const handleBorderColorSubmit = async () => {
        try {
            await client.put(`/api/shop/configure`, {
                perk_name: "animated_border_color",
                value: borderColorRef.current
            });
            await refreshUser();
        } catch {
            toast.error("Failed to save border color.");
        }
    };

    const handleWallpaperUpload = async (e) => {
        const file = e.target.files[0];
        // Clear the input so picking the same file again still fires change.
        e.target.value = '';
        if (!file) return;

        if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
            toast.error('Please select a valid image file (JPG, PNG, WebP).');
            return;
        }

        // The whole source is read into memory for the cropper
        if (file.size > WALLPAPER_SOURCE_MAX_BYTES) {
            toast.error('That image is too large. The maximum size is 25MB.');
            return;
        }

        const reader = new FileReader();
        reader.onload = () => {
            setCropImage(reader.result);
            setIsCropping(true);
        };
        reader.onerror = () => toast.error('Could not read that image. Please try again.');
        reader.readAsDataURL(file);
    };

    const handleSaveCrop = async () => {
        if (!cropperRef.current) return;
        setIsUploadingPic(true);

        try {
            const canvas = cropperRef.current.getCroppedCanvas({
                width: 1200,
                height: 400,
                imageSmoothingQuality: 'high'
            });

            canvas.toBlob(async (blob) => {
                if (!blob) {
                    toast.error('Failed to process image.');
                    setIsUploadingPic(false);
                    return;
                }

                const formData = new FormData();
                formData.append('profile_wallpaper', blob, 'wallpaper.jpg');

                try {
                    await client.post('/user/api/profile-wallpaper', formData);
                    
                    setIsCropping(false);
                    await refreshUser();
                } catch (error) {
                    toast.error(getErrorMessage(error, "Failed to upload wallpaper."));
                } finally {
                    setIsUploadingPic(false);
                }
            }, 'image/jpeg', 0.9);
        } catch (err) {
            console.error('Cropping error:', err);
            toast.error('Error cropping image.');
            setIsUploadingPic(false);
        }
    };

    useEffect(() => {
        // Closed (or unmounted) while the library was still loading: build nothing.
        let cancelled = false;

        if (isCropping) {
            loadCropper().then((Cropper) => {
                if (cancelled || !cropImgRef.current) return;
                cropperRef.current = new Cropper(cropImgRef.current, {
                    aspectRatio: 4 / 1,
                    viewMode: 2,
                    dragMode: 'move',
                    autoCropArea: 0.8,
                    restore: false,
                    guides: true,
                    center: true,
                    highlight: false,
                    cropBoxMovable: true,
                    cropBoxResizable: true,
                    minCropBoxWidth: 300,
                    minCropBoxHeight: 100,
                });
            }).catch((err) => {
                if (cancelled) return;
                console.error('Cropper load error:', err);
                toast.error('Could not load the image editor. Please try again.');
                setIsCropping(false);
            });
        }

        return () => {
            cancelled = true;
            if (cropperRef.current) {
                cropperRef.current.destroy();
                cropperRef.current = null;
            }
        };
    }, [isCropping]);

    if (isLoading) {
        return (
            <div data-testid="shop-loading" className="shop-loading" style={{ display: 'block', height: 'auto', padding: '2rem' }}>
                <div className="shop-items-grid">
                    {[1, 2, 3, 4, 5, 6].map(i => (
                        <div key={i} className="shop-item-card skeleton-mt" style={{ minHeight: '220px', padding: '1.5rem', background: 'var(--bg-secondary)', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
                            <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', marginBottom: '1rem' }}>
                                <Skeleton height="40px" width="40px" borderRadius="8px" />
                                <div className="flex-1">
                                    <Skeleton height="18px" width="60%" style={{ marginBottom: '8px' }} />
                                    <Skeleton height="14px" width="40%" />
                                </div>
                            </div>
                            <Skeleton height="80px" borderRadius="8px" className="mb-md" />
                            <Skeleton height="36px" width="100%" borderRadius="6px" />
                        </div>
                    ))}
                </div>
            </div>
        );
    }

    const getIconForItem = (item) => {
        if (item.name === "Chat Font Color") return <Palette size={24} />;
        if (item.name === "Custom Profile Wallpaper") return <ImageIcon size={24} />;
        if (item.name === "Auto Challenge Claimer") return <Zap size={24} />;
        if (item.name === "Permanent Double Duck") return <Bird size={24} />;
        return item.is_crowdfunded ? <Shield size={24} /> : item.is_purchased ? <Unlock size={24} /> : <Star size={24} />;
    };

    if (loadError && items.length === 0) {
        return (
            <div className="shop-page">
                <div className="shop-empty">
                    <p>Could not load the shop</p>
                    <button type="button" className="shop-btn-purchase" onClick={() => { setIsLoading(true); fetchItems(); }}>Try again</button>
                </div>
            </div>
        );
    }

    return (
        <div className="shop-page">
            {items.length === 0 && <p className="shop-empty">No items</p>}
            <div className="shop-items-grid">
                {items.map(item => {
                    const isAffordable = user?.packets >= item.base_price;

                    
                    return (
                        <div key={item.id} className={`shop-item-card ${item.is_purchased ? 'purchased' : ''}`}>
                            <div className="shop-item-header" style={{ alignItems: 'center' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    {getIconForItem(item)}
                                    <h3 style={{ margin: 0, fontSize: '1.1rem' }}>
                                        {item.name.replace('Profile ', '').replace('Permanent ', '').replace('Challenge ', '').replace('Font ', '')}
                                    </h3>
                                </div>
                                <div
                                    title={item.description}
                                    className="shop-item-info-btn"
                                    style={{ cursor: 'pointer', color: 'var(--text-muted)', display: 'flex', position: 'absolute', right: 0 }}
                                    role="button"
                                    tabIndex={0}
                                    aria-label={item.name}
                                    aria-expanded={infoId === item.id}
                                    onClick={() => setInfoId(infoId === item.id ? null : item.id)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            setInfoId(infoId === item.id ? null : item.id);
                                        }
                                    }}
                                >
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4"></path><path d="M12 8h.01"></path></svg>
                                </div>
                            </div>
                            {infoId === item.id && (
                                <p className="shop-item-info">{item.description}</p>
                            )}
                            
                            <div className="shop-item-content">
                                
                                {item.name === "Chat Font Color" && (
                                    <div className="shop-preview chat-preview">
                                        <div className="chat-bubble-preview">
                                            <strong>User:</strong> <span style={{ color: chatColor || 'var(--accent-color)', textShadow: '0 0 2px var(--shadow-dark)' }}>This is a test message to preview!</span>
                                        </div>
                                        <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <span id="shop-test-color-label" style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Test color:</span>
                                            <input 
                                                type="color" 
                                                aria-labelledby="shop-test-color-label" 
                                                value={chatColor} 
                                                onChange={(e) => setChatColor(e.target.value)}
                                                style={{ width: '24px', height: '24px', padding: '0', cursor: 'pointer', border: 'none', background: 'transparent' }}
                                            />
                                        </div>
                                    </div>
                                )}

                                {item.name === "Animated Profile Border" && (
                                    <div className="shop-preview border-preview">
                                        <div 
                                            className="animated-border-preview perk-animated-border"
                                            style={{ 
                                                '--border-speed': '1.5s',
                                                '--border-color': borderColor || 'var(--accent-color)'
                                            }}
                                        >
                                            <img src="/static/images/Default_pfp.jpg" alt="Avatar" />
                                        </div>
                                        {item.is_purchased && (
                                            <div style={{ marginTop: '15px', width: '100%' }}>
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                                        <span id="shop-rgb-label" style={{ fontSize: '0.9rem', fontWeight: 600 }}>RGB Color:</span>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                            <span style={{ fontSize: '0.8rem', fontFamily: 'monospace', color: 'var(--text-muted)' }}>
                                                                {borderColor.startsWith('#') ? borderColor.toUpperCase() : '#FAC815'}
                                                            </span>
                                                            <input 
                                                                type="color" 
                                                                aria-labelledby="shop-rgb-label"
                                                                value={borderColor.startsWith('#') ? borderColor : '#fac815'} 
                                                                onChange={(e) => {
                                                                    setBorderColor(e.target.value);
                                                                    borderColorRef.current = e.target.value;
                                                                }}
                                                                onBlur={handleBorderColorSubmit}
                                                                style={{ width: '24px', height: '24px', padding: '0', cursor: 'pointer', border: 'none', background: 'transparent' }}
                                                            />
                                                        </div>
                                                    </div>
                                                    {['r', 'g', 'b'].map(channel => {
                                                        const currentRgb = hexToRgb(borderColor);
                                                        const val = currentRgb[channel];
                                                        const label = channel === 'r' ? 'Red' : channel === 'g' ? 'Green' : 'Blue';
                                                        return (
                                                            <div key={channel} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', width: '36px' }}>{label}</span>
                                                                <input 
                                                                    type="range" 
                                                                    min="0" max="255" 
                                                                    aria-label={`${label} channel`}
                                                                    value={val} 
                                                                    onChange={(e) => handleRgbChange(channel, e.target.value)}
                                                                    onMouseUp={handleBorderColorSubmit}
                                                                    onTouchEnd={handleBorderColorSubmit}
                                                                    onKeyUp={(e) => { if (SLIDER_KEYS.has(e.key)) handleBorderColorSubmit(); }}
                                                                    onBlur={handleBorderColorSubmit}
                                                                    style={{ flex: 1, cursor: 'pointer' }}
                                                                />
                                                                <input 
                                                                    type="number" 
                                                                    min="0" max="255" 
                                                                    aria-label={`${label} channel value`}
                                                                    value={val}
                                                                    onChange={(e) => handleRgbChange(channel, e.target.value)}
                                                                    onBlur={handleBorderColorSubmit}
                                                                    className="form-control shop-channel-value"
                                                                    style={{ width: '60px', padding: '4px', fontSize: '0.9rem', textAlign: 'center' }}
                                                                />
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {item.name === "Custom Profile Wallpaper" && (
                                    <div className="shop-preview wallpaper-preview" style={{ padding: 0 }}>
                                        <div className="mini-profile-header">
                                            <div 
                                                className="mini-header-bg"
                                                style={{
                                                    backgroundImage: `url(${(item.is_purchased && user?.profile_wallpaper) ? (user.profile_wallpaper.startsWith('http') ? user.profile_wallpaper : (fullApiUrl + '/user/profile_wallpapers/' + user.profile_wallpaper)) : '/mobile_wallpaper_sample.png'})`,
                                                    backgroundSize: 'cover',
                                                    backgroundPosition: 'center'
                                                }}
                                            ></div>
                                            <div className="mini-header-content">
                                                <div className="mini-avatar">
                                                    <img src={user?.profile_picture_url ? getApiUrl(user.profile_picture_url) : '/static/images/Default_pfp.jpg'} alt="Avatar" />
                                                </div>
                                                <div className="mini-info">
                                                    <div className="mini-name">{user?.nickname || user?.username || 'Student'}</div>
                                                    <div className="mini-username">@{user?.username || 'student'}</div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {item.name === "Auto Challenge Claimer" && (
                                    <div className="shop-preview image-preview">
                                        <img src="/auto_challenge_claimer.png" alt="Claimer Preview" />
                                    </div>
                                )}

                                {item.name === "Auto Bitshift" && (
                                    <div className="shop-preview image-preview">
                                        <img src="/auto_bit_shift.png?v=3" alt="Bit Shift Preview" style={{ objectPosition: 'center 65%' }} />
                                    </div>
                                )}

                                {item.name === "Permanent Double Duck" && (
                                    <div className="shop-preview image-preview">
                                        <img src="/super_duck_2x.png?v=3" alt="Double Duck Preview" style={{ objectPosition: 'center 35%' }} />
                                    </div>
                                )}
                            </div>

                            <div className="shop-item-actions">
                                {item.is_purchased ? (
                                    item.name === "Chat Font Color" ? (
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%', justifyContent: 'space-between' }}>
                                            <span id="shop-color-label" style={{ fontSize: '0.9rem', fontWeight: 600 }}>Color:</span>
                                            <input 
                                                type="color" 
                                                aria-labelledby="shop-color-label" 
                                                value={chatColor} 
                                                onChange={handleColorChange}
                                                onBlur={handleColorSubmit}
                                                style={{ width: '40px', height: '40px', padding: '0', cursor: 'pointer', border: 'none', borderRadius: '4px', background: 'transparent' }}
                                            />
                                        </div>
                                    ) : item.name === "Custom Profile Wallpaper" ? (
                                        <div style={{ width: '100%', textAlign: 'center' }}>
                                            <input 
                                                type="file" 
                                                ref={wallpaperInputRef} 
                                                hidden 
                                                accept="image/*" 
                                                onChange={handleWallpaperUpload} 
                                            />
                                            <button 
                                                onClick={() => wallpaperInputRef.current?.click()} 
                                                className="shop-btn-purchase"
                                            >
                                                Upload Wallpaper
                                            </button>
                                        </div>
                                    ) : item.name === "Auto Challenge Claimer" ? (
                                        <div style={{ width: '100%', textAlign: 'center' }}>
                                            {/* eslint-disable-next-line jsx-a11y/anchor-is-valid, jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
                                            <a
                                                ref={(el) => { if (el) el.href = bookmarkletCode; }}
                                                className="shop-btn-purchase"
                                                style={{ display: 'inline-block', textDecoration: 'none', width: '100%', boxSizing: 'border-box', cursor: 'grab' }}
                                                title="Drag this button to your bookmarks bar!"
                                                onClick={(e) => { e.preventDefault(); alert("Drag me to your bookmarks bar! Don't click me here!"); }}
                                            >
                                                Claim Ducks
                                            </a>
                                            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px', display: 'block' }}>Drag to bookmarks bar</span>
                                        </div>
                                    ) : item.name === "Permanent Double Duck" ? (
                                        <button className="shop-btn-equipped" disabled style={{ background: 'var(--success-color)', color: 'white' }}>
                                            Permanently Equipped
                                        </button>
                                    ) : (
                                        <button className="shop-btn-equipped" disabled>
                                            Owned
                                        </button>
                                    )
                                ) : (
                                    <button 
                                        className={`shop-btn-purchase ${!isAffordable ? 'disabled' : ''}`}
                                        disabled={!isAffordable || purchasingId !== null}
                                        onClick={() => handlePurchase(item.id, item.name)}
                                    >
                                        {purchasingId === item.id ? <Loader2 className="spinner" size={16} /> : `${Number(item.base_price.toPrecision(12))} Packets`}
                                    </button>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>

            <WallpaperCropModal 
                isCropping={isCropping}
                cropImgRef={cropImgRef}
                cropImage={cropImage}
                isUploadingPic={isUploadingPic}
                onCancel={() => setIsCropping(false)}
                onSave={handleSaveCrop}
            />
        </div>
    );
};

export default Shop;
