"""GravWeave FP32 extension example. Preserves channel count and spatial size."""
from torch import nn


class Layer(nn.Module):
    def __init__(self, channels, dims):
        super().__init__()
        conv = nn.Conv2d if dims == 2 else nn.Conv3d
        self.filter = nn.Sequential(conv(channels, channels, 1), nn.SiLU())

    def forward(self, x):
        return x + self.filter(x)
