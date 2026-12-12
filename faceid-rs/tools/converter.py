"""Converte o SFace do OpenCV Zoo (face_recognition_sface_2021dec.onnx, licença Apache-2.0)
para o formato NFID lido por faceid-rs: normalizações dobradas nas convoluções, convoluções em
8 bits por canal e camada final em 4 bits por bloco de 64.

Uso: python converter.py face_recognition_sface_2021dec.onnx sface-norva.bin
Gera também sface-norva.bin.gz (o arquivo que vai para src/core/ia).
"""
import sys, struct, gzip, os
import numpy as np, onnx
from onnx import numpy_helper
m=onnx.load(sys.argv[1]); g=m.graph
W={t.name:numpy_helper.to_array(t).astype(np.float64) for t in g.initializer}
nodes=list(g.node)
layers=[]; i=0
def bn(n):
    gam,bet,mu,var=[W[x] for x in n.input[1:5]]
    eps=[a.f for a in n.attribute if a.name=='epsilon'][0]
    s=gam/np.sqrt(var+eps); return s, bet-mu*s
while i<len(nodes):
    n=nodes[i]
    if n.op_type=='Conv':
        a={x.name:onnx.helper.get_attribute_value(x) for x in n.attribute}
        w=W[n.input[1]]; b=W[n.input[2]] if len(n.input)>2 else np.zeros(w.shape[0])
        s,t=bn(nodes[i+1]); w=w*s[:,None,None,None]; b=b*s+t
        pr=W[nodes[i+2].input[1]].ravel()
        layers.append(dict(kind='dw' if a['group']>1 else ('pw' if w.shape[2]==1 else 'full'),w=w,b=b,stride=a['strides'][0],prelu=pr)); i+=3
    elif n.op_type=='BatchNormalization' and nodes[i+1].op_type=='Dropout':
        s1,t1=bn(n)  # 1024 canais, antes do flatten
        gm=nodes[i+3]; w=W[gm.input[1]]; b=W[gm.input[2]]
        s2,t2=bn(nodes[i+4])
        sc=np.repeat(s1,49); tc=np.repeat(t1,49)
        b=b+w@tc; w=w*sc[None,:]
        w=w*s2[:,None]; b=b*s2+t2
        layers.append(dict(kind='fc',w=w,b=b)); break
    else: i+=1
def quant(w,bits,block=None):
    q=2**(bits-1)-1; oc=w.shape[0]; f=w.reshape(oc,-1)
    if block:
        f2=f.reshape(oc,-1,block); sc=np.abs(f2).max(2)/q; sc[sc==0]=1
        r=np.round(f2/sc[:,:,None]).clip(-q,q); return (r*sc[:,:,None]).reshape(w.shape), r.astype(np.int8), sc
    sc=np.abs(f).max(1)/q; sc[sc==0]=1
    r=np.round(f/sc[:,None]).clip(-q,q); return (r*sc[:,None]).reshape(w.shape), r.astype(np.int8), sc
for L_ in layers:
    if L_['kind']=='fc': L_['wq'],L_['q'],L_['s']=quant(L_['w'],4,64)
    else: L_['wq'],L_['q'],L_['s']=quant(L_['w'],8)
out=bytearray(b'NFID'); out+=struct.pack('<II',1,len(layers))
K={'full':0,'dw':1,'pw':2,'fc':3}
for l in layers:
    q=l['q']; cout=q.shape[0]
    if l['kind']=='fc':
        cin=l['w'].shape[1]; blk=64
        out+=struct.pack('<BBHIII',3,1,0,cout,cin,blk)
        out+=l['s'].astype('<f4').tobytes(); out+=l['b'].astype('<f4').tobytes()
        v=(q.reshape(cout,cin).astype(np.int16)+8).astype(np.uint8).ravel()
        out+=(v[0::2]|(v[1::2]<<4)).astype(np.uint8).tobytes()
    else:
        cin=l['w'].shape[1]
        out+=struct.pack('<BBHII',K[l['kind']],l['stride'],0,cout,cin)
        out+=l['s'].astype('<f4').tobytes(); out+=l['b'].astype('<f4').tobytes(); out+=l['prelu'].astype('<f4').tobytes()
        out+=q.astype(np.int8).tobytes()
open(sys.argv[2],'wb').write(out)
gzip.open(sys.argv[2]+'.gz','wb',9).write(out)
import os; print(len(out), os.path.getsize(sys.argv[2]+'.gz'))
