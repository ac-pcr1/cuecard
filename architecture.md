# DLZ room control: architecture

```mermaid
flowchart LR
  subgraph Operator
    TAB[Tablet: run-of-show page]
    SD[Stream Decks]
  end

  subgraph LAN["Control LAN / isolated VLAN"]
    SVC["Node service<br/>run-of-show engine<br/>auto-mix loop<br/>safety guard + dry-run"]
    COMP[Bitfocus Companion]
    MCP["Claude MCP<br/>(optional)"]
  end

  DLZ[Mackie DLZ Creator<br/>built-in AutoMix]
  OBS[OBS]
  CAM[Bolin N2 PTZ]
  ZOOM[Zoom / Teams]

  TAB -->|HTTP / WebSocket| SVC
  SD --> COMP
  SVC -->|HTTP / OSC: fire mode| COMP
  MCP -.->|same API, same guard| SVC
  SVC <-->|Socket.IO :80<br/>meters + writes| DLZ
  COMP -->|obs-websocket| OBS
  COMP -->|VISCA over IP presets| CAM
  COMP -->|DLZ module| DLZ
  CAM -->|NDI HX3 / USB| OBS
  DLZ -->|NDI audio| OBS
  OBS -->|virtual cam + program audio| ZOOM
  ZOOM -->|far-end audio, mix-minus| DLZ
```
