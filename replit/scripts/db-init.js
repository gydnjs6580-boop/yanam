#!/usr/bin/env node
/* 표 만들기 (서버도 처음 DB 를 쓸 때 자동으로 실행함). node scripts/db-init.js */
const { pool, init } = require("../lib/db");
init().then(() => { console.log("schema ok"); return pool.end(); }).catch(e => { console.error(e.message); process.exit(1); });
