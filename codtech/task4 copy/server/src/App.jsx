import React, { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:4000';
function randColor(){ return `hsl(${Math.floor(Math.random()*360)},70%,55%)`; }
function debounce(fn, ms){ let t; return (...a)=>{ clearTimeout(t); t = setTimeout(()=>fn(...a), ms); } }

export default function App(){
  const params = new URLSearchParams(location.search);
  const docId = location.pathname.startsWith('/doc/') ? location.pathname.split('/doc/')[1] : (params.get('doc') || 'demo');

  const [name, setName] = useState(localStorage.getItem('name') || 'Guest');
  const [color, setColor] = useState(localStorage.getItem('color') || randColor());
  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState('markdown');
  const [content, setContent] = useState('');
  const [version, setVersion] = useState(0);
  const [peers, setPeers] = useState([]);
  const [status, setStatus] = useState('Connecting...');

  const socket = useMemo(()=> io(SERVER_URL, { transports: ['websocket'] }), []);
  const textRef = useRef(null);

  useEffect(()=>{
    localStorage.setItem('name', name);
    localStorage.setItem('color', color);
  }, [name, color]);

  useEffect(()=>{
    socket.on('connect', ()=> setStatus('Connected'));
    socket.on('disconnect', ()=> setStatus('Disconnected'));

    socket.emit('join', { docId, name, color });

    socket.on('doc:init', (doc)=>{
      setTitle(doc.title); setLanguage(doc.language); setContent(doc.content); setVersion(doc.version);
    });

    socket.on('doc:apply', (doc)=>{
      setTitle(doc.title); setLanguage(doc.language); setContent(doc.content); setVersion(doc.version);
    });

    socket.on('doc:reject', (serverDoc)=>{
      // Server is ahead; accept authoritative state
      setTitle(serverDoc.title); setLanguage(serverDoc.language); setContent(serverDoc.content); setVersion(serverDoc.version);
    });

    socket.on('presence:update', (arr)=> setPeers(arr));

    return ()=>{ socket.disconnect(); };
  }, []);

  const sendUpdate = useMemo(()=> debounce((next)=>{
    socket.emit('doc:update', { docId, ...next });
  }, 400), []);

  function onContentChange(e){
    const next = e.target.value;
    setContent(next);
    sendUpdate({ content: next, title, language, version });
  }
  function onTitleChange(e){
    const next = e.target.value; setTitle(next);
    sendUpdate({ content, title: next, language, version });
  }
  function onLangChange(e){
    const next = e.target.value; setLanguage(next);
    sendUpdate({ content, title, language: next, version });
  }

  return (
    <div className="app">
      <div className="topbar">
        <strong>Realtime Collab</strong>
        <span className="badge">Doc: {docId}</span>
        <input type="text" value={title} onChange={onTitleChange} placeholder="Untitled document" />
        <select className="select" value={language} onChange={onLangChange}>
          <option value="markdown">Markdown</option>
          <option value="plaintext">P