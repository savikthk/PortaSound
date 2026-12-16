package httpapi

import (
	"bytes"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"mime"
	"net/http"
	"strconv"

	"audio-store/internal/shop"
)

func (a api) registerProducts(admin *http.ServeMux) {
	admin.HandleFunc("GET /api/v1/admin/products", a.products)
	admin.HandleFunc("POST /api/v1/admin/products", a.saveProduct)
	admin.HandleFunc("POST /api/v1/admin/products/{slug}/photo", a.uploadPhoto)
	admin.HandleFunc("GET /api/v1/admin/products/{slug}/photo", a.photo(true))
}

func (a api) registerPhotos(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/products/{slug}/photo", a.photo(false))
}

func (a api) products(w http.ResponseWriter, r *http.Request) {
	p, err := parseList(r.URL.RawQuery, false)
	if err != nil {
		fail(w, http.StatusBadRequest, "invalid_filter")
		return
	}
	items, err := a.store.ManagedProducts(r.Context(), p.limit+1, p.offset)
	sendList(w, items, p.limit, err)
}

func (a api) saveProduct(w http.ResponseWriter, r *http.Request) {
	var input shop.ManagedProduct
	if !readJSON(w, r, &input) {
		return
	}
	saved, err := a.store.SaveProduct(r.Context(), input)
	if err != nil {
		productError(w, err)
		return
	}
	auditObject(w, saved.Slug)
	status := http.StatusOK
	if input.Revision == 0 {
		status = http.StatusCreated
	}
	respond(w, status, saved)
}

func productError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, shop.ErrProductConflict):
		fail(w, http.StatusConflict, "product_conflict")
	case errors.Is(err, shop.ErrInvalidProduct):
		fail(w, http.StatusBadRequest, "invalid_product")
	case errors.Is(err, shop.ErrProductNotFound):
		fail(w, http.StatusNotFound, "product_not_found")
	default:
		serverError(w, err)
	}
}

func (a api) photo(includeHidden bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		media, data, err := a.store.Photo(r.Context(), r.PathValue("slug"), includeHidden)
		if err != nil {
			productError(w, err)
			return
		}
		w.Header().Set("Content-Type", media)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		w.WriteHeader(http.StatusOK)
		if r.Method != http.MethodHead {
			_, _ = w.Write(data)
		}
	}
}

const maxPhoto = 5 << 20

// One raster in memory at a time, independently of request rate limits.
var processingPhoto = make(chan struct{}, 1)

type photoBuffer struct{ bytes.Buffer }

var errPhotoSize = errors.New("photo too large")

func (b *photoBuffer) Write(p []byte) (int, error) {
	if len(p) > maxPhoto-b.Len() {
		return 0, errPhotoSize
	}
	return b.Buffer.Write(p)
}

// Decode and re-encode so that camera metadata, original filenames and
// trailing bytes cannot become part of a public storefront image.
func cleanPhoto(media string, data []byte) ([]byte, error) {
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || media != "image/"+format {
		return nil, errors.New("invalid image format")
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > 8192 || cfg.Height > 8192 || cfg.Width*cfg.Height > 16_000_000 {
		return nil, errPhotoSize
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	var dst photoBuffer
	if media == "image/jpeg" {
		err = jpeg.Encode(&dst, img, &jpeg.Options{Quality: 90})
	} else {
		err = png.Encode(&dst, img)
	}
	return dst.Bytes(), err
}

func (a api) uploadPhoto(w http.ResponseWriter, r *http.Request) {
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || len(r.Header.Values("Content-Type")) != 1 || (media != "image/jpeg" && media != "image/png") {
		fail(w, http.StatusUnsupportedMediaType, "invalid_photo")
		return
	}
	tag := r.Header.Get("If-Match")
	if len(r.Header.Values("If-Match")) != 1 || len(tag) < 3 || tag[0] != '"' || tag[len(tag)-1] != '"' {
		fail(w, http.StatusBadRequest, "invalid_product")
		return
	}
	revision, err := strconv.ParseInt(tag[1:len(tag)-1], 10, 64)
	if err != nil || revision < 1 {
		fail(w, http.StatusBadRequest, "invalid_product")
		return
	}
	select {
	case processingPhoto <- struct{}{}:
		defer func() { <-processingPhoto }()
	default:
		fail(w, http.StatusTooManyRequests, "photo_busy")
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxPhoto))
	var limit *http.MaxBytesError
	if errors.As(err, &limit) {
		fail(w, http.StatusRequestEntityTooLarge, "photo_too_large")
		return
	}
	if err != nil {
		fail(w, http.StatusBadRequest, "invalid_photo")
		return
	}
	data, err := cleanPhoto(media, raw)
	if errors.Is(err, errPhotoSize) {
		fail(w, http.StatusRequestEntityTooLarge, "photo_too_large")
		return
	}
	if err != nil {
		fail(w, http.StatusBadRequest, "invalid_photo")
		return
	}
	saved, err := a.store.SavePhoto(r.Context(), r.PathValue("slug"), revision, media, data)
	if err != nil {
		productError(w, err)
		return
	}
	respond(w, http.StatusOK, saved)
}
