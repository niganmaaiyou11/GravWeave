"""GravWeave weighted Huber loss. Exclude fixed cells from the reduction."""
from torch import nn
from torch.nn import functional as F


class WeightedLoss(nn.Module):
    def forward(self, prediction, target, weight):
        terms = F.huber_loss(prediction, target, reduction="none", delta=0.5)
        return (weight * terms).sum() / weight.sum().clamp_min(1.0)
