// bc-odbc: BaseCraft's ODBC helper. One connection per process, kept running; JSON lines on stdin and stdout.
// Both ways the JSON is plain ASCII: a text or binary value is a string of its bytes, one character per byte (U+0000-U+00FF,
// \u00XX outside printable ASCII), so no character set is converted here: BaseCraft decodes and encodes them
// (src/main/connectors/odbc/charset.ts). A wide-character column (SQL_WCHAR...) is the exception: it arrives as UTF-8.
// The driver manager is loaded at run time (no link-time ODBC dependency).
//
// Request {"id":n,"op":...}; answer {"id":n,"ok":true,...} or {"id":n,"error":{"state","native","message"}}.
//   open {connection}       -> dbms, version, quote, txn, absolute, nullsLow, functions {string, numeric, timedate, system,
//                              convert, add, diff, oj}, likeEscape
//   tables                  -> rows [schema, name, type]
//   columns {schema, table} -> columns [table, name, type, typeName, size, digits, nullable], primaryKey [table, column, seq],
//                              statistics [table, nonUnique, index, type, position, column]  (every value as text)
//   exec {sql, params}      -> cursor + columns [name, type, size, digits, nullable], or affected
//                              params: [{type: ODBC SQL type, size, digits, value: bytes | null}]
//   fetch {cursor, n, skip} -> rows (after `skip` rows passed over unread), done (a cursor read to its end is closed)
//   close {cursor}; begin; commit; rollback
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN /* no winsock.h: its send() is not ours */
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#else
#include <dlfcn.h>
#endif
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sql.h>
#include <sqlext.h>

#define ODBC_FUNCS(X) \
  X(SQLAllocHandle, (SQLSMALLINT, SQLHANDLE, SQLHANDLE *)) \
  X(SQLFreeHandle, (SQLSMALLINT, SQLHANDLE)) \
  X(SQLSetEnvAttr, (SQLHENV, SQLINTEGER, SQLPOINTER, SQLINTEGER)) \
  X(SQLSetConnectAttr, (SQLHDBC, SQLINTEGER, SQLPOINTER, SQLINTEGER)) \
  X(SQLDriverConnect, (SQLHDBC, SQLHWND, SQLCHAR *, SQLSMALLINT, SQLCHAR *, SQLSMALLINT, SQLSMALLINT *, SQLUSMALLINT)) \
  X(SQLDisconnect, (SQLHDBC)) \
  X(SQLGetInfo, (SQLHDBC, SQLUSMALLINT, SQLPOINTER, SQLSMALLINT, SQLSMALLINT *)) \
  X(SQLTables, (SQLHSTMT, SQLCHAR *, SQLSMALLINT, SQLCHAR *, SQLSMALLINT, SQLCHAR *, SQLSMALLINT, SQLCHAR *, SQLSMALLINT)) \
  X(SQLColumns, (SQLHSTMT, SQLCHAR *, SQLSMALLINT, SQLCHAR *, SQLSMALLINT, SQLCHAR *, SQLSMALLINT, SQLCHAR *, SQLSMALLINT)) \
  X(SQLPrimaryKeys, (SQLHSTMT, SQLCHAR *, SQLSMALLINT, SQLCHAR *, SQLSMALLINT, SQLCHAR *, SQLSMALLINT)) \
  X(SQLStatistics, (SQLHSTMT, SQLCHAR *, SQLSMALLINT, SQLCHAR *, SQLSMALLINT, SQLCHAR *, SQLSMALLINT, SQLUSMALLINT, SQLUSMALLINT)) \
  X(SQLExecDirect, (SQLHSTMT, SQLCHAR *, SQLINTEGER)) \
  X(SQLBindParameter, (SQLHSTMT, SQLUSMALLINT, SQLSMALLINT, SQLSMALLINT, SQLSMALLINT, SQLULEN, SQLSMALLINT, SQLPOINTER, SQLLEN, SQLLEN *)) \
  X(SQLNumResultCols, (SQLHSTMT, SQLSMALLINT *)) \
  X(SQLDescribeCol, (SQLHSTMT, SQLUSMALLINT, SQLCHAR *, SQLSMALLINT, SQLSMALLINT *, SQLSMALLINT *, SQLULEN *, SQLSMALLINT *, SQLSMALLINT *)) \
  X(SQLRowCount, (SQLHSTMT, SQLLEN *)) \
  X(SQLFetch, (SQLHSTMT)) \
  X(SQLGetData, (SQLHSTMT, SQLUSMALLINT, SQLSMALLINT, SQLPOINTER, SQLLEN, SQLLEN *)) \
  X(SQLEndTran, (SQLSMALLINT, SQLHANDLE, SQLSMALLINT)) \
  X(SQLGetDiagRec, (SQLSMALLINT, SQLHANDLE, SQLSMALLINT, SQLCHAR *, SQLINTEGER *, SQLCHAR *, SQLSMALLINT, SQLSMALLINT *))
#define DECLARE(name, args) static SQLRETURN (SQL_API *f_##name) args;
ODBC_FUNCS(DECLARE)

static const char *const LIBS[] = {
#ifdef _WIN32
  "odbc32.dll",
#elif defined(__APPLE__)
  "/opt/homebrew/lib/libodbc.2.dylib", "/usr/local/lib/libodbc.2.dylib", "/opt/local/lib/libodbc.2.dylib", "libodbc.2.dylib",
  "/usr/lib/libiodbc.2.dylib", "/usr/local/iODBC/lib/libiodbc.2.dylib", "libiodbc.2.dylib",
#else
  "libodbc.so.2", "libodbc.so.1", "libodbc.so",
#endif
  NULL };

/* The first driver manager found that has every function. */
static int load(void) {
  for (const char *const *l = LIBS; *l; l++) {
#ifdef _WIN32
    HMODULE h = LoadLibraryA(*l);
#define SYM(n) ((void *)GetProcAddress(h, n))
#else
    void *h = dlopen(*l, RTLD_NOW | RTLD_GLOBAL);
#define SYM(n) dlsym(h, n)
#endif
    if (!h) continue;
    int ok = 1;
#define LOAD(name, args) ok = ok && (*(void **)&f_##name = SYM(#name)) != NULL;
    ODBC_FUNCS(LOAD)
    if (ok) return 1;
  }
  return 0;
}

/* --- JSON in: a tree over the request line, strings decoded in place (an escape is never shorter than its byte) --- */
enum { T_NULL, T_BOOL, T_NUM, T_STR, T_ARR, T_OBJ };
typedef struct Node { int type; char *s; size_t len; double num; char *key; size_t keylen; struct Node *kid, *next; } Node;
static char *in;
static Node **made; static size_t nmade, capmade;

static Node *node(void) {
  if (nmade == capmade) {
    size_t c = capmade ? capmade * 2 : 256;
    Node **m = realloc(made, c * sizeof *m);
    if (!m) return NULL;
    made = m; capmade = c;
  }
  Node *n = calloc(1, sizeof *n);
  if (n) made[nmade++] = n;
  return n;
}
static void free_nodes(void) { while (nmade) free(made[--nmade]); }
static void ws(void) { while (*in == ' ' || *in == '\t' || *in == '\r' || *in == '\n') in++; }
static int hex4(const char *p) {
  int v = 0;
  for (int i = 0; i < 4; i++) {
    char c = p[i];
    int d = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
    if (d < 0) return -1; /* stops at the line's end too */
    v = v * 16 + d;
  }
  return v;
}
static int str(char **out, size_t *len) {
  if (*in != '"') return 0;
  char *w = ++in;
  *out = w;
  while (*in != '"') {
    unsigned char c = (unsigned char)*in;
    if (!c) return 0;
    if (c != '\\') { *w++ = (char)c; in++; continue; }
    char e = in[1];
    if (!e) return 0;
    in += 2;
    switch (e) {
      case '"': *w++ = '"'; break;
      case '\\': *w++ = '\\'; break;
      case '/': *w++ = '/'; break;
      case 'b': *w++ = '\b'; break;
      case 'f': *w++ = '\f'; break;
      case 'n': *w++ = '\n'; break;
      case 'r': *w++ = '\r'; break;
      case 't': *w++ = '\t'; break;
      case 'u': { int v = hex4(in); if (v < 0 || v > 0xFF) return 0; *w++ = (char)v; in += 4; break; }
      default: return 0;
    }
  }
  *len = (size_t)(w - *out);
  in++;
  return 1;
}
static Node *value(int depth) {
  ws();
  Node *n = depth > 32 ? NULL : node();
  if (!n) return NULL;
  if (*in == '"') { n->type = T_STR; return str(&n->s, &n->len) ? n : NULL; }
  if (*in == '{' || *in == '[') {
    int obj = *in == '{';
    char close = obj ? '}' : ']';
    n->type = obj ? T_OBJ : T_ARR;
    in++; ws();
    if (*in == close) { in++; return n; }
    for (Node **tail = &n->kid;;) {
      char *k = NULL; size_t kl = 0;
      if (obj) { ws(); if (!str(&k, &kl)) return NULL; ws(); if (*in++ != ':') return NULL; }
      Node *c = value(depth + 1);
      if (!c) return NULL;
      c->key = k; c->keylen = kl; *tail = c; tail = &c->next;
      ws();
      if (*in == ',') { in++; continue; }
      if (*in == close) { in++; return n; }
      return NULL;
    }
  }
  if (!strncmp(in, "null", 4)) { n->type = T_NULL; in += 4; return n; }
  if (!strncmp(in, "true", 4)) { n->type = T_BOOL; n->num = 1; in += 4; return n; }
  if (!strncmp(in, "false", 5)) { n->type = T_BOOL; in += 5; return n; }
  char *e;
  n->num = strtod(in, &e);
  if (e == in) return NULL;
  n->type = T_NUM; in = e;
  return n;
}
static Node *get(Node *o, const char *key) {
  size_t kl = strlen(key);
  for (Node *c = o && o->type == T_OBJ ? o->kid : NULL; c; c = c->next) if (c->keylen == kl && !memcmp(c->key, key, kl)) return c;
  return NULL;
}
static int is(Node *s, const char *v) { return s && s->type == T_STR && s->len == strlen(v) && !memcmp(s->s, v, s->len); }

/* --- JSON out: an answer is built whole, then written as one line (an error half-way never leaves half a line) --- */
static char *ob; static size_t olen, ocap;
static void oput(const char *s, size_t n) {
  if (olen + n + 1 > ocap) {
    size_t c = ocap ? ocap : 65536;
    while (c < olen + n + 1) c *= 2;
    char *b = realloc(ob, c);
    if (!b) { fputs("out of memory\n", stderr); exit(3); }
    ob = b; ocap = c;
  }
  memcpy(ob + olen, s, n);
  olen += n;
}
static void ostr(const char *s) { oput(s, strlen(s)); }
static void ofmt(const char *f, ...) {
  char b[128];
  va_list a; va_start(a, f);
  int n = vsnprintf(b, sizeof b, f, a);
  va_end(a);
  oput(b, n < 0 ? 0 : (size_t)n < sizeof b ? (size_t)n : sizeof b - 1);
}
static void obytes(const unsigned char *b, size_t n) {
  oput("\"", 1);
  for (size_t i = 0; i < n; i++) {
    unsigned c = b[i];
    if (c == '"' || c == '\\') { char e[2] = { '\\', (char)c }; oput(e, 2); }
    else if (c >= 0x20 && c < 0x7f) { char e = (char)c; oput(&e, 1); }
    else ofmt("\\u%04x", c);
  }
  oput("\"", 1);
}
static void otext(const char *s) { obytes((const unsigned char *)s, strlen(s)); }
static void ok_start(double id) { olen = 0; ofmt("{\"id\":%.0f,\"ok\":true", id); }
static void send(void) { oput("}\n", 2); fwrite(ob, 1, olen, stdout); fflush(stdout); olen = 0; }
static void fail(double id, const char *state, const char *message) {
  olen = 0;
  ofmt("{\"id\":%.0f,\"error\":{\"state\":", id); otext(state); ostr(",\"native\":0,\"message\":"); otext(message); ostr("}");
  send();
}
/* The driver's diagnostics: the first record's state and native code, the first three messages joined. */
static void fail_odbc(double id, SQLSMALLINT type, SQLHANDLE h) {
  SQLCHAR state[6] = "HY000", first[6] = "HY000", msg[1024];
  SQLINTEGER native = 0, first_native = 0;
  SQLSMALLINT len = 0;
  char all[3100];
  size_t at = 0;
  for (SQLSMALLINT i = 1; i <= 3; i++) {
    if (!SQL_SUCCEEDED(f_SQLGetDiagRec(type, h, i, state, &native, msg, sizeof msg, &len))) break;
    if (i == 1) { memcpy(first, state, sizeof first); first_native = native; }
    size_t m = strlen((char *)msg);
    if (at && at + 1 < sizeof all) all[at++] = ' ';
    if (at + m >= sizeof all) m = sizeof all - at - 1;
    memcpy(all + at, msg, m);
    at += m;
  }
  olen = 0;
  ofmt("{\"id\":%.0f,\"error\":{\"state\":", id); otext((char *)first);
  ofmt(",\"native\":%ld,\"message\":", (long)first_native); obytes((unsigned char *)all, at); ostr("}");
  send();
}
static int state_is(SQLSMALLINT type, SQLHANDLE h, const char *want) {
  SQLCHAR state[6], msg[8]; SQLINTEGER native; SQLSMALLINT len;
  return SQL_SUCCEEDED(f_SQLGetDiagRec(type, h, 1, state, &native, msg, sizeof msg, &len)) && !memcmp(state, want, 5);
}

/* --- values --- */
static unsigned char *vbuf; static size_t vcap;
static int room(size_t n) {
  if (n <= vcap) return 1;
  size_t c = vcap ? vcap : 65536;
  while (c < n) c *= 2;
  unsigned char *b = realloc(vbuf, c);
  if (!b) return 0;
  vbuf = b; vcap = c;
  return 1;
}
/* One value, every part (SQLGetData until SQL_NO_DATA): its bytes in vbuf, or *null. */
static SQLRETURN read_value(SQLHSTMT st, SQLUSMALLINT col, SQLSMALLINT ctype, size_t *len, int *null) {
  size_t at = 0, term = ctype == SQL_C_CHAR ? 1 : ctype == SQL_C_WCHAR ? sizeof(SQLWCHAR) : 0;
  *null = 0;
  for (;;) {
    if (!room(at + 65536)) return SQL_ERROR;
    SQLLEN ind = 0, space = (SQLLEN)(vcap - at);
    SQLRETURN r = f_SQLGetData(st, col, ctype, vbuf + at, space, &ind);
    if (r == SQL_NO_DATA) break;
    if (!SQL_SUCCEEDED(r)) return r;
    if (ind == SQL_NULL_DATA) { *null = 1; return SQL_SUCCESS; }
    /* It fits (a text keeps its terminator), or 01004: the buffer filled and more follows. */
    if (r == SQL_SUCCESS || (ind != SQL_NO_TOTAL && ind <= space - (SQLLEN)term)) { at += (size_t)ind; break; }
    at += (size_t)space - term;
  }
  *len = at;
  return SQL_SUCCESS;
}
/* A wide value (2-byte UTF-16 units, or 4-byte units with iODBC) as UTF-8. */
static void owide(const unsigned char *w, size_t bytes) {
  size_t n = bytes / sizeof(SQLWCHAR), o = 0;
  unsigned char *u = malloc(n * 4 + 1);
  if (!u) { oput("null", 4); return; }
  const SQLWCHAR *s = (const SQLWCHAR *)(const void *)w;
  for (size_t i = 0; i < n; i++) {
    unsigned long c = s[i];
    if (sizeof(SQLWCHAR) == 2 && c >= 0xD800 && c < 0xDC00 && i + 1 < n && s[i + 1] >= 0xDC00 && s[i + 1] < 0xE000)
      c = 0x10000 + ((c - 0xD800) << 10) + (s[++i] - 0xDC00);
    if (c < 0x80) u[o++] = (unsigned char)c;
    else if (c < 0x800) { u[o++] = (unsigned char)(0xC0 | c >> 6); u[o++] = (unsigned char)(0x80 | (c & 0x3F)); }
    else if (c < 0x10000) { u[o++] = (unsigned char)(0xE0 | c >> 12); u[o++] = (unsigned char)(0x80 | (c >> 6 & 0x3F)); u[o++] = (unsigned char)(0x80 | (c & 0x3F)); }
    else { u[o++] = (unsigned char)(0xF0 | c >> 18); u[o++] = (unsigned char)(0x80 | (c >> 12 & 0x3F)); u[o++] = (unsigned char)(0x80 | (c >> 6 & 0x3F)); u[o++] = (unsigned char)(0x80 | (c & 0x3F)); }
  }
  obytes(u, o);
  free(u);
}
/* Text and binary columns come as their bytes, wide ones as UTF-8, anything else as the driver's text. */
static SQLSMALLINT ctype_of(SQLSMALLINT t) {
  switch (t) {
    case SQL_CHAR: case SQL_VARCHAR: case SQL_LONGVARCHAR: case SQL_BINARY: case SQL_VARBINARY: case SQL_LONGVARBINARY: return SQL_C_BINARY;
    case SQL_WCHAR: case SQL_WVARCHAR: case SQL_WLONGVARCHAR: return SQL_C_WCHAR;
    default: return SQL_C_CHAR;
  }
}
/* One value out; a driver that refuses SQL_C_BINARY for a text column (07006) is asked for SQL_C_CHAR, then for good. */
static int put_value(SQLHSTMT st, SQLUSMALLINT col, SQLSMALLINT *ctype) {
  size_t len; int null;
  SQLRETURN r = read_value(st, col, *ctype, &len, &null);
  if (!SQL_SUCCEEDED(r) && *ctype == SQL_C_BINARY && state_is(SQL_HANDLE_STMT, st, "07006")) {
    *ctype = SQL_C_CHAR;
    r = read_value(st, col, *ctype, &len, &null);
  }
  if (!SQL_SUCCEEDED(r)) return 0;
  if (null) oput("null", 4);
  else if (*ctype == SQL_C_WCHAR) owide(vbuf, len);
  else obytes(vbuf, len);
  return 1;
}
/* Every row of a catalog result, the columns `pick` (1-based), every value as text. */
static int put_rows(SQLHSTMT st, const SQLUSMALLINT *pick, int n) {
  oput("[", 1);
  for (int row = 0;; row++) {
    SQLRETURN r = f_SQLFetch(st);
    if (r == SQL_NO_DATA) break;
    if (!SQL_SUCCEEDED(r)) return 0;
    if (row) oput(",", 1);
    oput("[", 1);
    for (int i = 0; i < n; i++) {
      SQLSMALLINT ct = SQL_C_CHAR;
      if (i) oput(",", 1);
      if (!put_value(st, pick[i], &ct)) return 0;
    }
    oput("]", 1);
  }
  oput("]", 1);
  return 1;
}

/* --- the connection, the cursors --- */
static SQLHENV env; static SQLHDBC dbc;
#define MAXCUR 64
static struct { SQLHSTMT st; SQLSMALLINT n; SQLSMALLINT *ct; } cur[MAXCUR];
static void close_cursor(int k) {
  if (!cur[k].st) return;
  f_SQLFreeHandle(SQL_HANDLE_STMT, cur[k].st);
  free(cur[k].ct);
  cur[k].st = NULL; cur[k].ct = NULL; cur[k].n = 0;
}
static SQLHSTMT new_stmt(double id) {
  SQLHSTMT st = NULL;
  if (!SQL_SUCCEEDED(f_SQLAllocHandle(SQL_HANDLE_STMT, dbc, &st))) { fail_odbc(id, SQL_HANDLE_DBC, dbc); return NULL; }
  return st;
}
static int cursor_of(double id, Node *req) {
  Node *c = get(req, "cursor");
  int k = c && c->type == T_NUM ? (int)c->num : -1;
  if (k < 0 || k >= MAXCUR || !cur[k].st) { fail(id, "BC001", "no such cursor"); return -1; }
  return k;
}

static void op_open(double id, Node *req) {
  Node *c = get(req, "connection");
  if (dbc) { fail(id, "BC001", "already open"); return; }
  if (!c || c->type != T_STR) { fail(id, "BC001", "connection"); return; }
  if (!env) {
    if (!SQL_SUCCEEDED(f_SQLAllocHandle(SQL_HANDLE_ENV, SQL_NULL_HANDLE, &env))) { env = NULL; fail(id, "BC001", "environment"); return; }
    f_SQLSetEnvAttr(env, SQL_ATTR_ODBC_VERSION, (SQLPOINTER)SQL_OV_ODBC3, 0);
  }
  if (!SQL_SUCCEEDED(f_SQLAllocHandle(SQL_HANDLE_DBC, env, &dbc))) { fail_odbc(id, SQL_HANDLE_ENV, env); dbc = NULL; return; }
  SQLCHAR out[1024]; SQLSMALLINT outlen = 0;
  if (!SQL_SUCCEEDED(f_SQLDriverConnect(dbc, NULL, (SQLCHAR *)c->s, (SQLSMALLINT)c->len, out, sizeof out, &outlen, SQL_DRIVER_NOPROMPT))) {
    fail_odbc(id, SQL_HANDLE_DBC, dbc);
    f_SQLFreeHandle(SQL_HANDLE_DBC, dbc);
    dbc = NULL;
    return;
  }
  SQLCHAR dbms[256] = "", ver[256] = "", quote[8] = "";
  SQLUSMALLINT txn = 0; SQLUINTEGER cursors = 0;
  f_SQLGetInfo(dbc, SQL_DBMS_NAME, dbms, sizeof dbms, NULL);
  f_SQLGetInfo(dbc, SQL_DBMS_VER, ver, sizeof ver, NULL);
  f_SQLGetInfo(dbc, SQL_IDENTIFIER_QUOTE_CHAR, quote, sizeof quote, NULL);
  f_SQLGetInfo(dbc, SQL_TXN_CAPABLE, &txn, sizeof txn, NULL);
  f_SQLGetInfo(dbc, SQL_STATIC_CURSOR_ATTRIBUTES1, &cursors, sizeof cursors, NULL);
  ok_start(id);
  ostr(",\"dbms\":"); otext((char *)dbms);
  ostr(",\"version\":"); otext((char *)ver);
  ostr(",\"quote\":"); otext((char *)quote);
  ofmt(",\"txn\":%s,\"absolute\":%s", txn != SQL_TC_NONE ? "true" : "false", cursors & SQL_CA1_ABSOLUTE ? "true" : "false");
  /* The scalar functions ({fn ...}), CONVERT, date intervals and outer joins ({oj ...}) the driver says it takes: bitmasks of
   * sqlext.h; LIKE's ESCAPE clause, "Y" or "N". */
  static const struct { const char *name; SQLUSMALLINT info; } MASKS[] = {
    { "string", SQL_STRING_FUNCTIONS }, { "numeric", SQL_NUMERIC_FUNCTIONS }, { "timedate", SQL_TIMEDATE_FUNCTIONS },
    { "system", SQL_SYSTEM_FUNCTIONS }, { "convert", SQL_CONVERT_FUNCTIONS }, { "add", SQL_TIMEDATE_ADD_INTERVALS },
    { "diff", SQL_TIMEDATE_DIFF_INTERVALS }, { "oj", SQL_OJ_CAPABILITIES } };
  ostr(",\"functions\":{");
  for (size_t i = 0; i < sizeof MASKS / sizeof MASKS[0]; i++) {
    SQLUINTEGER m = 0;
    if (!SQL_SUCCEEDED(f_SQLGetInfo(dbc, MASKS[i].info, &m, sizeof m, NULL))) m = 0;
    ofmt("%s\"%s\":%lu", i ? "," : "", MASKS[i].name, (unsigned long)m);
  }
  SQLCHAR esc[4] = "N";
  f_SQLGetInfo(dbc, SQL_LIKE_ESCAPE_CLAUSE, esc, sizeof esc, NULL);
  SQLUSMALLINT nc = SQL_NC_HIGH;
  f_SQLGetInfo(dbc, SQL_NULL_COLLATION, &nc, sizeof nc, NULL);
  ofmt("},\"likeEscape\":%s,\"nullsLow\":%s", esc[0] == 'Y' ? "true" : "false", nc == SQL_NC_LOW ? "true" : "false");
  send();
}
static void op_tables(double id) {
  static const SQLUSMALLINT pick[] = { 2, 3, 4 };
  SQLHSTMT st = new_stmt(id);
  if (!st) return;
  ok_start(id);
  ostr(",\"rows\":");
  if (!SQL_SUCCEEDED(f_SQLTables(st, NULL, 0, NULL, 0, NULL, 0, NULL, 0)) || !put_rows(st, pick, 3)) fail_odbc(id, SQL_HANDLE_STMT, st);
  else send();
  f_SQLFreeHandle(SQL_HANDLE_STMT, st);
}
/* Columns, primary key and unique indexes of one table. The name is a search pattern for the driver (`_` and `%`): the
 * answer carries each row's table name and the client keeps the exact ones. A driver without SQLPrimaryKeys or SQLStatistics
 * gives an empty list there. */
static void op_columns(double id, Node *req) {
  static const SQLUSMALLINT pc[] = { 3, 4, 5, 6, 7, 9, 11 }, pk[] = { 3, 4, 5 }, ps[] = { 3, 4, 6, 7, 8, 9 };
  Node *t = get(req, "table"), *s = get(req, "schema");
  if (!t || t->type != T_STR) { fail(id, "BC001", "table"); return; }
  SQLCHAR *sn = s && s->type == T_STR && s->len ? (SQLCHAR *)s->s : NULL;
  SQLSMALLINT sl = sn ? (SQLSMALLINT)s->len : 0, tl = (SQLSMALLINT)t->len;
  SQLHSTMT st = new_stmt(id);
  if (!st) return;
  ok_start(id);
  ostr(",\"columns\":");
  if (!SQL_SUCCEEDED(f_SQLColumns(st, NULL, 0, sn, sl, (SQLCHAR *)t->s, tl, NULL, 0)) || !put_rows(st, pc, 7)) {
    fail_odbc(id, SQL_HANDLE_STMT, st);
    f_SQLFreeHandle(SQL_HANDLE_STMT, st);
    return;
  }
  f_SQLFreeHandle(SQL_HANDLE_STMT, st);
  ostr(",\"primaryKey\":");
  size_t mark = olen;
  if (!(st = new_stmt(id))) return;
  if (!SQL_SUCCEEDED(f_SQLPrimaryKeys(st, NULL, 0, sn, sl, (SQLCHAR *)t->s, tl)) || !put_rows(st, pk, 3)) { olen = mark; ostr("[]"); }
  f_SQLFreeHandle(SQL_HANDLE_STMT, st);
  ostr(",\"statistics\":");
  mark = olen;
  if (!(st = new_stmt(id))) return;
  if (!SQL_SUCCEEDED(f_SQLStatistics(st, NULL, 0, sn, sl, (SQLCHAR *)t->s, tl, SQL_INDEX_UNIQUE, SQL_QUICK)) || !put_rows(st, ps, 6)) { olen = mark; ostr("[]"); }
  f_SQLFreeHandle(SQL_HANDLE_STMT, st);
  send();
}
static void op_exec(double id, Node *req) {
  Node *sql = get(req, "sql"), *params = get(req, "params");
  if (!sql || sql->type != T_STR) { fail(id, "BC001", "sql"); return; }
  size_t np = 0;
  for (Node *p = params && params->type == T_ARR ? params->kid : NULL; p; p = p->next) np++;
  SQLLEN *ind = calloc(np ? np : 1, sizeof *ind);
  SQLHSTMT st = ind ? new_stmt(id) : NULL;
  if (!st) { free(ind); if (!ind) fail(id, "BC001", "out of memory"); return; }
  SQLUSMALLINT i = 0;
  for (Node *p = np ? params->kid : NULL; p; p = p->next, i++) {
    Node *t = get(p, "type"), *sz = get(p, "size"), *dg = get(p, "digits"), *v = get(p, "value");
    SQLSMALLINT type = (SQLSMALLINT)(t && t->type == T_NUM ? t->num : SQL_VARCHAR);
    int has = v && v->type == T_STR;
    int bin = type == SQL_BINARY || type == SQL_VARBINARY || type == SQL_LONGVARBINARY;
    ind[i] = has ? (SQLLEN)v->len : SQL_NULL_DATA;
    SQLULEN size = sz && sz->type == T_NUM ? (SQLULEN)sz->num : has && v->len ? v->len : 1;
    if (!SQL_SUCCEEDED(f_SQLBindParameter(st, (SQLUSMALLINT)(i + 1), SQL_PARAM_INPUT, bin ? SQL_C_BINARY : SQL_C_CHAR, type, size,
        (SQLSMALLINT)(dg && dg->type == T_NUM ? dg->num : 0), has ? (SQLPOINTER)v->s : NULL, has ? (SQLLEN)v->len : 0, &ind[i]))) {
      fail_odbc(id, SQL_HANDLE_STMT, st);
      f_SQLFreeHandle(SQL_HANDLE_STMT, st); free(ind);
      return;
    }
  }
  SQLRETURN r = f_SQLExecDirect(st, (SQLCHAR *)sql->s, (SQLINTEGER)sql->len);
  free(ind);
  if (r != SQL_NO_DATA && !SQL_SUCCEEDED(r)) { fail_odbc(id, SQL_HANDLE_STMT, st); f_SQLFreeHandle(SQL_HANDLE_STMT, st); return; }
  SQLSMALLINT n = 0;
  if (r != SQL_NO_DATA) f_SQLNumResultCols(st, &n);
  if (n <= 0) {
    SQLLEN affected = 0;
    if (r != SQL_NO_DATA) f_SQLRowCount(st, &affected);
    f_SQLFreeHandle(SQL_HANDLE_STMT, st);
    ok_start(id); ofmt(",\"affected\":%ld", (long)affected); send();
    return;
  }
  int k = 0;
  while (k < MAXCUR && cur[k].st) k++;
  SQLSMALLINT *ct = k < MAXCUR ? calloc((size_t)n, sizeof *ct) : NULL;
  if (!ct) { f_SQLFreeHandle(SQL_HANDLE_STMT, st); fail(id, "BC001", "too many cursors"); return; }
  ok_start(id);
  ofmt(",\"cursor\":%d,\"columns\":[", k);
  for (SQLUSMALLINT c = 1; c <= (SQLUSMALLINT)n; c++) {
    SQLCHAR name[512] = ""; SQLSMALLINT nl = 0, type = 0, digits = 0, nullable = 0; SQLULEN size = 0;
    f_SQLDescribeCol(st, c, name, sizeof name, &nl, &type, &size, &digits, &nullable);
    ct[c - 1] = ctype_of(type);
    if (c > 1) oput(",", 1);
    oput("[", 1); otext((char *)name);
    ofmt(",%d,%lu,%d,%s]", type, (unsigned long)size, digits, nullable == SQL_NO_NULLS ? "false" : "true");
  }
  oput("]", 1);
  cur[k].st = st; cur[k].n = n; cur[k].ct = ct;
  send();
}
static void op_fetch(double id, Node *req) {
  int k = cursor_of(id, req);
  if (k < 0) return;
  Node *nn = get(req, "n"), *sk = get(req, "skip");
  long want = nn && nn->type == T_NUM && nn->num > 0 ? (long)nn->num : 100;
  long skip = sk && sk->type == T_NUM && sk->num > 0 ? (long)sk->num : 0;
  int done = 0;
  for (; skip > 0; skip--) {
    SQLRETURN r = f_SQLFetch(cur[k].st);
    if (r == SQL_NO_DATA) { done = 1; want = 0; break; }
    if (!SQL_SUCCEEDED(r)) { fail_odbc(id, SQL_HANDLE_STMT, cur[k].st); close_cursor(k); return; }
  }
  ok_start(id);
  ostr(",\"rows\":[");
  for (long row = 0; row < want; row++) {
    SQLRETURN r = f_SQLFetch(cur[k].st);
    if (r == SQL_NO_DATA) { done = 1; break; }
    if (!SQL_SUCCEEDED(r)) { fail_odbc(id, SQL_HANDLE_STMT, cur[k].st); close_cursor(k); return; }
    if (row) oput(",", 1);
    oput("[", 1);
    for (SQLUSMALLINT c = 1; c <= (SQLUSMALLINT)cur[k].n; c++) {
      if (c > 1) oput(",", 1);
      if (!put_value(cur[k].st, c, &cur[k].ct[c - 1])) { fail_odbc(id, SQL_HANDLE_STMT, cur[k].st); close_cursor(k); return; }
    }
    oput("]", 1);
  }
  ofmt("],\"done\":%s", done ? "true" : "false");
  if (done) close_cursor(k);
  send();
}
static void op_end(double id, SQLSMALLINT how) {
  if (!SQL_SUCCEEDED(f_SQLEndTran(SQL_HANDLE_DBC, dbc, how))) { fail_odbc(id, SQL_HANDLE_DBC, dbc); return; }
  f_SQLSetConnectAttr(dbc, SQL_ATTR_AUTOCOMMIT, (SQLPOINTER)SQL_AUTOCOMMIT_ON, 0);
  ok_start(id); send();
}

static int read_line(char **buf, size_t *cap) {
  size_t n = 0; int c;
  while ((c = getchar()) != EOF && c != '\n') {
    if (n + 2 > *cap) {
      size_t nc = *cap ? *cap * 2 : 65536;
      char *b = realloc(*buf, nc);
      if (!b) { fputs("out of memory\n", stderr); exit(3); }
      *buf = b; *cap = nc;
    }
    (*buf)[n++] = (char)c;
  }
  if (c == EOF && n == 0) return 0;
  if (!*buf) { *buf = malloc(1); *cap = 1; if (!*buf) exit(3); }
  (*buf)[n] = 0;
  return 1;
}

int main(void) {
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  int loaded = load();
  char *line = NULL; size_t cap = 0;
  while (read_line(&line, &cap)) {
    in = line;
    Node *req = value(0), *idn = get(req, "id"), *op = get(req, "op");
    double id = idn && idn->type == T_NUM ? idn->num : 0;
    if (!req || !op || op->type != T_STR) fail(id, "BC001", "bad request");
    else if (!loaded) fail(id, "BC002", "noDriverManager");
    else if (is(op, "open")) op_open(id, req);
    else if (!dbc) fail(id, "BC001", "not open");
    else if (is(op, "tables")) op_tables(id);
    else if (is(op, "columns")) op_columns(id, req);
    else if (is(op, "exec")) op_exec(id, req);
    else if (is(op, "fetch")) op_fetch(id, req);
    else if (is(op, "close")) { Node *c = get(req, "cursor"); int k = c && c->type == T_NUM ? (int)c->num : -1; if (k >= 0 && k < MAXCUR) close_cursor(k); ok_start(id); send(); }
    else if (is(op, "begin")) {
      if (SQL_SUCCEEDED(f_SQLSetConnectAttr(dbc, SQL_ATTR_AUTOCOMMIT, (SQLPOINTER)SQL_AUTOCOMMIT_OFF, 0))) { ok_start(id); send(); }
      else fail_odbc(id, SQL_HANDLE_DBC, dbc);
    }
    else if (is(op, "commit")) op_end(id, SQL_COMMIT);
    else if (is(op, "rollback")) op_end(id, SQL_ROLLBACK);
    else fail(id, "BC001", "unknown op");
    free_nodes();
  }
  for (int k = 0; k < MAXCUR; k++) close_cursor(k);
  if (dbc) { f_SQLDisconnect(dbc); f_SQLFreeHandle(SQL_HANDLE_DBC, dbc); }
  if (env) f_SQLFreeHandle(SQL_HANDLE_ENV, env);
  return 0;
}
