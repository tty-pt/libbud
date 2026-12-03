FOLDER := bud
share-dir := bud
share-flat := htdocs/bud-cap.js
PC_FILES := bud.pc
_LSP_TARGETS-MinGW64 :=
_LSP_TARGETS-${cross} ?= cx-lsp cx_lsp_test
_LSP_BIN-MinGW64 :=
_LSP_BIN-${cross} ?= cx-lsp
all := libbud bud_test bud_reconcile_test cx cx_test ${_LSP_TARGETS-${cross}}
INSTALL_BIN := cx ${_LSP_BIN-${cross}}

LDLIBS-libbud :=
libbud-obj-y := src/bud_tpl.o src/bud_render.o src/bud_runtime.o src/bud_json.o src/bud_reconcile.o src/bud_dom_host.o
LDLIBS-bud_test := -lbud
LDLIBS-bud_reconcile_test := -lbud
cx-obj-y := src/cx_transpile.o
cx_test-obj-y := src/cx_transpile.o
cx-lsp-obj-y := src/cx_transpile.o src/cx_lsp_index.o src/cx_lsp_features.o

WASM_SRCS := src/libbud.c src/bud_tpl.c src/bud_render.c src/bud_runtime.c src/bud_json.c src/bud_reconcile.c src/bud_dom_host.c npm/wasm/bud_wasm.c
WASM_GLOBAL_BASE := 1376256
WASM_EXPORTS := bud_element bud_text bud_set_attr bud_append bud_render_html bud_vdom_diff bud_free
WASM_LIB_SRCS := src/libbud.c src/bud_tpl.c src/bud_render.c src/bud_runtime.c src/bud_json.c src/bud_reconcile.c src/bud_dom_host.c

include ttypt/include.mk

CFLAGS += $(EXTRA_CFLAGS)

test: all
	LD_LIBRARY_PATH=./lib ./bin/bud_test
	LD_LIBRARY_PATH=./lib ./bin/bud_reconcile_test
	./bin/cx_test
	[ ! -x ./bin/cx_lsp_test ] || ./bin/cx_lsp_test ./bin/cx-lsp

.PHONY: all test

